import { Router } from 'express'
import type { CartItem, CartListResult } from '@weshop/shared'
import { MAX_CART_ITEM_QUANTITY } from '@weshop/shared'
import { requireAuth } from '../auth.js'
import { databaseNow, entityId, getDb, toApi } from '../db.js'
import { setOperationError } from '../operation-context.js'
import { BusinessError } from '../operation-error.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { isUniqueConstraintError } from '../utils/prisma-error.js'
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

interface LockedCartItem {
  id: bigint
  product_id: bigint
  sku_id: bigint
  quantity: number
}

/** 数量更新必须基于锁定行，不能基于事务外的查询结果。 */
async function lockOwnedItem(uid: number, id: number | string): Promise<LockedCartItem | undefined> {
  const rows = await getDb().$queryRaw<LockedCartItem[]>`
    SELECT id, product_id, sku_id, quantity
    FROM cart_items
    WHERE id = ${entityId(id)} AND user_id = ${entityId(uid)}
    LIMIT 1 FOR UPDATE
  `
  return rows[0]
}

async function lockItemBySku(uid: number, skuId: number): Promise<LockedCartItem | undefined> {
  const rows = await getDb().$queryRaw<LockedCartItem[]>`
    SELECT id, product_id, sku_id, quantity
    FROM cart_items
    WHERE user_id = ${entityId(uid)} AND sku_id = ${entityId(skuId)}
    LIMIT 1 FOR UPDATE
  `
  return rows[0]
}

/** 只标记购物车新行的唯一竞争，其他数据库异常不得触发业务重试。 */
class CartInsertConflict extends Error {}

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

/** 加购：既有行锁读累加；新行唯一竞争回滚后重试，确保前后数量真实且不丢失更新 */
cartRouter.post('/', auditRoute('cart', 'add'), async (req, res) => {
  const uid = res.locals.uid as number
  const result = validateCartAdd(req.body)
  if (result.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: result.errors })
  }

  const { product_id, sku_id, quantity } = result.value
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await inOperationTransaction(async () => {
        const sku = await getSkuWithProduct(product_id, sku_id)
        if (!sku) throw new BusinessError(404, 'not_found', '规格不存在')
        if (sku.product.status !== 'on') {
          throw new BusinessError(400, 'invalid_state', `商品已下架：${sku.product.name}`)
        }

        // 普通查询只用于选择路径；一旦存在，计算必须改用 FOR UPDATE 返回的最新行。
        const candidate = await getDb().cartItem.findUnique({
          where: { user_id_sku_id: { user_id: entityId(uid), sku_id: entityId(sku_id) } },
          select: { id: true },
        })
        const existing = candidate ? await lockItemBySku(uid, sku_id) : undefined
        const before = existing?.quantity ?? 0
        const next = Math.min(before + quantity, MAX_CART_ITEM_QUANTITY)
        if (next > sku.stock) {
          throw new BusinessError(400, 'out_of_stock', `库存不足：${sku.product.name}（${sku.name}）仅剩 ${sku.stock} 件`)
        }

        let itemId: bigint
        if (existing) {
          await getDb().cartItem.update({
            where: { id: existing.id },
            data: { quantity: next, updated_at: databaseNow() },
          })
          itemId = existing.id
        }
        else {
          let created
          try {
            created = await getDb().cartItem.create({
              data: {
                user_id: entityId(uid),
                product_id: entityId(product_id),
                sku_id: entityId(sku_id),
                quantity: next,
              },
            })
          }
          catch (error) {
            if (isUniqueConstraintError(error)) throw new CartInsertConflict()
            throw error
          }
          itemId = created.id
        }

        await recordOperation({
          result: 'success',
          target: { type: 'cart_item', id: itemId, name: `${sku.product.name} / ${sku.name}` },
          changes: [{ field: 'quantity', before, after: next }],
          metadata: { product_id, sku_id },
        })
      })
      break
    }
    catch (error) {
      if (!(error instanceof CartInsertConflict) || attempt === 1) throw error
      // 冲突事务已完整回滚；下一次会通过锁读既有行并累加。
    }
  }
  res.status(201).json(await listCart(uid))
})

/** 修改数量（仅本人记录，锁读前后值，不超过 SKU 库存） */
cartRouter.put('/:id', auditRoute('cart', 'update_quantity', { type: 'cart_item', idParam: 'id' }), async (req, res) => {
  const uid = res.locals.uid as number
  const result = validateCartQuantity(req.body)
  if (result.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: result.errors })
  }

  await inOperationTransaction(async () => {
    const existing = await lockOwnedItem(uid, req.params.id)
    if (!existing) throw new BusinessError(404, 'not_found', '购物车记录不存在')
    const productId = Number(existing.product_id)
    const skuId = Number(existing.sku_id)
    const sku = await getSkuWithProduct(productId, skuId)
    if (sku && result.value.quantity > sku.stock) {
      throw new BusinessError(400, 'out_of_stock', `库存不足：${sku.product.name}（${sku.name}）仅剩 ${sku.stock} 件`)
    }

    await getDb().cartItem.update({
      where: { id: existing.id },
      data: { quantity: result.value.quantity, updated_at: databaseNow() },
    })
    await recordOperation({
      result: 'success',
      target: {
        type: 'cart_item',
        id: existing.id,
        name: sku ? `${sku.product.name} / ${sku.name}` : '',
      },
      changes: [{ field: 'quantity', before: existing.quantity, after: result.value.quantity }],
      metadata: { product_id: productId, sku_id: skuId },
    })
  })
  res.json(await listCart(uid))
})

/** 删除购物车项（仅本人记录） */
cartRouter.delete('/:id', auditRoute('cart', 'delete', { type: 'cart_item', idParam: 'id' }), async (req, res) => {
  const uid = res.locals.uid as number
  await inOperationTransaction(async () => {
    const existing = await lockOwnedItem(uid, req.params.id)
    if (!existing) throw new BusinessError(404, 'not_found', '购物车记录不存在')
    await getDb().cartItem.delete({ where: { id: existing.id } })
    await recordOperation({
      result: 'success',
      target: { type: 'cart_item', id: existing.id },
      changes: [{ field: 'quantity', before: existing.quantity, after: 0 }],
      metadata: { product_id: Number(existing.product_id), sku_id: Number(existing.sku_id) },
    })
  })
  res.json({ ok: true })
})
