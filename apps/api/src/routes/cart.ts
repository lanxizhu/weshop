import { Router } from 'express'
import type { CartItem, CartListResult } from '@weshop/shared'
import { MAX_CART_ITEM_QUANTITY } from '@weshop/shared'
import { requireAuth } from '../auth.js'
import { databaseNow, entityId, getDb, toApi } from '../db.js'
import { validateCartAdd, validateCartQuantity } from '../validate.js'

export const cartRouter = Router()

// 购物车全部接口都需要登录，uid 取自令牌而非请求参数
cartRouter.use(requireAuth)

async function listCart(uid: number): Promise<CartListResult> {
  const rows = await getDb().cartItem.findMany({
    where: { user_id: entityId(uid) },
    include: {
      product: {
        select: {
          name: true,
          status: true,
          images: {
            select: { url: true },
            orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
            take: 1,
          },
        },
      },
      sku: { select: { name: true, price: true, stock: true, image: true } },
    },
    orderBy: { id: 'desc' },
  })
  const items: CartItem[] = rows.map((row) => {
    const { product, sku, ...item } = row
    const price = Number(sku.price)
    return {
      ...toApi(item),
      name: product.name,
      sku_name: sku.name,
      price,
      stock: sku.stock,
      status: product.status,
      image: sku.image || product.images[0]?.url || '',
      subtotal: Math.round(price * row.quantity * 100) / 100,
      invalid: product.status !== 'on' || sku.stock < row.quantity,
    } as CartItem
  })
  const valid = items.filter((item) => !item.invalid)
  return {
    items,
    total_quantity: valid.reduce((sum, item) => sum + item.quantity, 0),
    total_amount: Math.round(valid.reduce((sum, item) => sum + item.subtotal, 0) * 100) / 100,
  }
}

async function getOwnedItem(uid: number, id: number | string) {
  return getDb().cartItem.findFirst({
    where: { id: entityId(id), user_id: entityId(uid) },
  })
}

async function getSkuWithProduct(productId: number, skuId: number) {
  return getDb().productSku.findFirst({
    where: { id: entityId(skuId), product_id: entityId(productId) },
    include: { product: { select: { name: true, status: true } } },
  })
}

/** 购物车列表 */
cartRouter.get('/', async (_req, res) => {
  res.json(await listCart(res.locals.uid as number))
})

/** 加购：同规格已存在则累加数量（封顶 99 且不超过 SKU 库存） */
cartRouter.post('/', async (req, res) => {
  const uid = res.locals.uid as number
  const result = validateCartAdd(req.body)
  if (result.errors) return res.status(400).json({ errors: result.errors })

  const { product_id, sku_id, quantity } = result.value
  const sku = await getSkuWithProduct(product_id, sku_id)
  if (!sku) return res.status(404).json({ errors: ['规格不存在'] })
  if (sku.product.status !== 'on') return res.status(400).json({ errors: [`商品已下架：${sku.product.name}`] })

  const existing = await getDb().cartItem.findUnique({
    where: { user_id_sku_id: { user_id: entityId(uid), sku_id: entityId(sku_id) } },
  })
  const next = Math.min((existing?.quantity ?? 0) + quantity, MAX_CART_ITEM_QUANTITY)
  if (next > sku.stock) return res.status(400).json({ errors: [`库存不足：${sku.product.name}（${sku.name}）仅剩 ${sku.stock} 件`] })

  if (existing) {
    await getDb().cartItem.update({
      where: { id: existing.id },
      data: { quantity: next, updated_at: databaseNow() },
    })
  }
  else {
    await getDb().cartItem.create({
      data: {
        user_id: entityId(uid),
        product_id: entityId(product_id),
        sku_id: entityId(sku_id),
        quantity: next,
      },
    })
  }
  res.status(201).json(await listCart(uid))
})

/** 修改数量（仅本人记录，不超过 SKU 库存） */
cartRouter.put('/:id', async (req, res) => {
  const uid = res.locals.uid as number
  const existing = await getOwnedItem(uid, req.params.id)
  if (!existing) return res.status(404).json({ errors: ['购物车记录不存在'] })

  const result = validateCartQuantity(req.body)
  if (result.errors) return res.status(400).json({ errors: result.errors })

  const sku = await getSkuWithProduct(Number(existing.product_id), Number(existing.sku_id))
  if (sku && result.value.quantity > sku.stock) {
    return res.status(400).json({ errors: [`库存不足：${sku.product.name}（${sku.name}）仅剩 ${sku.stock} 件`] })
  }

  await getDb().cartItem.update({
    where: { id: existing.id },
    data: { quantity: result.value.quantity, updated_at: databaseNow() },
  })
  res.json(await listCart(uid))
})

/** 删除购物车项（仅本人记录） */
cartRouter.delete('/:id', async (req, res) => {
  const uid = res.locals.uid as number
  const existing = await getOwnedItem(uid, req.params.id)
  if (!existing) return res.status(404).json({ errors: ['购物车记录不存在'] })

  await getDb().cartItem.delete({ where: { id: existing.id } })
  res.json({ ok: true })
})
