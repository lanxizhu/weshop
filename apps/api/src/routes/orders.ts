import { Router } from 'express'
import type { Address, Order, OrderItem, OrderStatus } from '@weshop/shared'
import { requireAuth } from '../auth.js'
import { ORDER_TIMEOUT_SECONDS } from '../config.js'
import {
  databaseNow,
  entityId,
  getDb,
  inTransaction,
  syncProductDerivedFields,
  toApi,
  writeStockLog,
} from '../db.js'
import type { EntityId } from '../database.js'
import type { Order as OrderRow, Prisma, Shipment as ShipmentRow } from '../generated/prisma/client.js'
import { trackingRefreshRateLimit } from '../rate-limit.js'
import { refreshShipmentTracking, ShippingIntegrationError } from '../services/shipping-integration.js'
import { validateOrderCreate } from '../validate.js'

export const ordersRouter = Router()

// 订单 C 端接口都需要登录，uid 取自令牌而非请求参数
ordersRouter.use(requireAuth)

const ORDER_STATUSES: OrderStatus[] = ['pending', 'paid', 'shipped', 'completed', 'cancelled']

export async function getOrderItems(orderId: EntityId): Promise<OrderItem[]> {
  const rows = await getDb().orderItem.findMany({
    where: { order_id: entityId(orderId) },
    orderBy: { id: 'asc' },
  })
  return toApi(rows)
}

/** 批量读取订单明细并保持每组内 id 顺序，供订单列表与导出复用 */
export async function getOrderItemsForOrders(orderIds: EntityId[]): Promise<Map<number, OrderItem[]>> {
  const grouped = new Map<number, OrderItem[]>()
  if (orderIds.length === 0) return grouped
  const rows = await getDb().orderItem.findMany({
    where: { order_id: { in: orderIds.map(entityId) } },
    orderBy: [{ order_id: 'asc' }, { id: 'asc' }],
  })
  for (const row of toApi(rows)) {
    grouped.set(row.order_id, [...(grouped.get(row.order_id) ?? []), row])
  }
  return grouped
}

type OrderWithShipment = OrderRow & { shipment: ShipmentRow | null }

async function withItems(order: OrderWithShipment): Promise<Order> {
  return { ...toApi(order), items: await getOrderItems(order.id) } as Order
}

/** 仅按「归属当前用户」查询订单，防止越权读写他人订单 */
async function getOwnedOrder(uid: number, id: EntityId): Promise<Order | undefined> {
  const order = await getDb().order.findFirst({
    where: { id: entityId(id), user_id: entityId(uid) },
    include: { shipment: { include: { tracks: { orderBy: { sort_order: 'asc' } } } } },
  })
  return order ? withItems(order) : undefined
}

async function generateOrderNo(): Promise<string> {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  for (let index = 0; index < 5; index++) {
    const orderNo = `WS${stamp}${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`
    if (!await getDb().order.findUnique({ where: { order_no: orderNo }, select: { id: true } })) return orderNo
  }
  throw new Error('订单号生成失败，请重试')
}

/** 取消订单并回补库存（须在事务内调用）：只回补明细快照的原规格，规格已删时记录未回补 */
export async function cancelOrderAndRestock(orderId: EntityId, reason: string, operator = ''): Promise<void> {
  const order = await getDb().order.findUnique({
    where: { id: entityId(orderId) },
    select: { order_no: true },
  })
  const orderNo = order?.order_no ?? String(orderId)
  const items = await getOrderItems(orderId)
  const touchedProducts = new Set<number>()
  for (const item of items) {
    let sku = item.sku_id > 0
      ? await getDb().productSku.findUnique({ where: { id: entityId(item.sku_id) } })
      : null
    if (item.sku_id <= 0) {
      const candidates = await getDb().productSku.findMany({
        where: { product_id: entityId(item.product_id) },
        take: 2,
      })
      sku = candidates.length === 1 ? candidates[0]! : null
    }
    if (sku) {
      await getDb().productSku.update({
        where: { id: sku.id },
        data: { stock: { increment: item.quantity }, updated_at: databaseNow() },
      })
      await writeStockLog({
        product_id: item.product_id,
        sku_id: Number(sku.id),
        sku_name: sku.name,
        delta: item.quantity,
        stock_after: sku.stock + item.quantity,
        reason: 'cancel',
        ref: orderNo,
        operator,
      })
    }
    else {
      await writeStockLog({
        product_id: item.product_id,
        sku_id: item.sku_id,
        sku_name: item.sku_name,
        delta: item.quantity,
        stock_after: 0,
        reason: 'cancel',
        ref: `${orderNo}（原规格不可用，库存未回补）`,
        operator,
      })
    }
    touchedProducts.add(item.product_id)
  }
  for (const productId of touchedProducts) await syncProductDerivedFields(productId)
  await getDb().order.update({
    where: { id: entityId(orderId) },
    data: {
      status: 'cancelled',
      cancelled_at: databaseNow(),
      cancel_reason: reason,
      updated_at: databaseNow(),
    },
  })
}

/** 关闭超时未支付订单并回补库存；条件认领保证重复扫描或并发实例不会重复回补 */
export async function closeExpiredOrders(): Promise<number> {
  const cutoff = new Date(databaseNow().getTime() - ORDER_TIMEOUT_SECONDS * 1000)
  const expired = await getDb().order.findMany({
    where: { status: 'pending', created_at: { lte: cutoff } },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  let closed = 0
  for (const { id } of expired) {
    const changed = await inTransaction(async () => {
      const claimed = await getDb().order.updateMany({
        where: { id, status: 'pending' },
        data: { status: 'cancelled' },
      })
      if (claimed.count === 0) return false
      await cancelOrderAndRestock(id, '超时未支付，系统自动取消', 'system:order-timeout')
      return true
    })
    if (changed) closed += 1
  }
  return closed
}

/** 下单：事务内校验商品与规格 → 原子扣 SKU 库存 → 写订单与快照 → 写流水 → 同步派生字段 → 清理购物车 */
ordersRouter.post('/', async (req, res) => {
  const uid = res.locals.uid as number
  const result = validateOrderCreate(req.body)
  if (result.errors) return res.status(400).json({ errors: result.errors })

  const { source, address_id, remark } = result.value
  const addressRow = await getDb().address.findFirst({
    where: { id: entityId(address_id), user_id: entityId(uid) },
  })
  if (!addressRow) return res.status(400).json({ errors: ['收货地址不存在'] })
  const address = toApi(addressRow) as Address

  interface Line {
    product_id: number
    sku_id: number
    quantity: number
    cart_item_id?: number
  }
  const lines: Line[] = []
  if (source.type === 'cart') {
    const rows = await getDb().cartItem.findMany({
      where: { user_id: entityId(uid), id: { in: source.item_ids.map(entityId) } },
      select: { id: true, product_id: true, sku_id: true, quantity: true },
    })
    if (rows.length !== source.item_ids.length) return res.status(400).json({ errors: ['购物车选中项不存在，请刷新购物车'] })
    lines.push(...rows.map((row) => ({
      cart_item_id: Number(row.id),
      product_id: Number(row.product_id),
      sku_id: Number(row.sku_id),
      quantity: row.quantity,
    })))
  }
  else {
    lines.push({ product_id: source.product_id, sku_id: source.sku_id, quantity: source.quantity })
  }

  try {
    const order = await inTransaction(async () => {
      let total = 0
      const touchedProducts = new Set<number>()
      const orderNo = await generateOrderNo()
      const created = await getDb().order.create({
        data: {
          order_no: orderNo,
          user_id: entityId(uid),
          total_amount: 0,
          receiver: address.receiver,
          phone: address.phone,
          province: address.province,
          city: address.city,
          district: address.district,
          detail: address.detail,
          remark: remark ?? '',
        },
      })

      for (const line of lines) {
        const sku = await getDb().productSku.findFirst({
          where: { id: entityId(line.sku_id), product_id: entityId(line.product_id) },
          include: { product: { select: { name: true, status: true } } },
        })
        if (!sku) throw new Error('商品规格不存在，请刷新后重试')
        if (sku.product.status !== 'on') throw new Error(`商品已下架：${sku.product.name}`)
        const deducted = await getDb().productSku.updateMany({
          where: {
            id: entityId(line.sku_id),
            product_id: entityId(line.product_id),
            stock: { gte: line.quantity },
          },
          data: { stock: { decrement: line.quantity }, updated_at: databaseNow() },
        })
        if (deducted.count === 0) throw new Error(`库存不足：${sku.product.name}（${sku.name}）`)
        const firstImage = sku.image ? null : await getDb().productImage.findFirst({
          where: { product_id: entityId(line.product_id) },
          orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
        })
        await getDb().orderItem.create({
          data: {
            order_id: created.id,
            product_id: entityId(line.product_id),
            sku_id: entityId(line.sku_id),
            sku_name: sku.name,
            product_name: sku.product.name,
            product_image: sku.image || firstImage?.url || '',
            price: sku.price,
            quantity: line.quantity,
          },
        })
        total += Number(sku.price) * line.quantity
        touchedProducts.add(line.product_id)
        await writeStockLog({
          product_id: line.product_id,
          sku_id: line.sku_id,
          sku_name: sku.name,
          delta: -line.quantity,
          stock_after: sku.stock - line.quantity,
          reason: 'order',
          ref: orderNo,
          operator: `user:${uid}`,
        })
        if (line.cart_item_id !== undefined) {
          await getDb().cartItem.deleteMany({ where: { id: entityId(line.cart_item_id) } })
        }
      }

      for (const productId of touchedProducts) await syncProductDerivedFields(productId)
      await getDb().order.update({
        where: { id: created.id },
        data: { total_amount: Math.round(total * 100) / 100 },
      })
      return (await getOwnedOrder(uid, created.id))!
    })
    res.status(201).json({ order })
  }
  catch (error) {
    res.status(400).json({ errors: [error instanceof Error ? error.message : '下单失败，请重试'] })
  }
})

/** 本人订单列表（可按状态筛选，每条带明细） */
ordersRouter.get('/', async (req, res) => {
  const uid = res.locals.uid as number
  const status = String(req.query.status ?? 'all')
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '10'), 10) || 10))
  const where: Prisma.OrderWhereInput = { user_id: entityId(uid) }
  if (status !== 'all' && ORDER_STATUSES.includes(status as OrderStatus)) where.status = status

  const [total, rows] = await Promise.all([
    getDb().order.count({ where }),
    getDb().order.findMany({
      where,
      include: { shipment: true },
      orderBy: { id: 'desc' },
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
  ])
  const itemsByOrder = await getOrderItemsForOrders(rows.map((order) => order.id))
  res.json({
    orders: rows.map((order) => ({ ...toApi(order), items: itemsByOrder.get(Number(order.id)) ?? [] })),
    total,
    page,
    pageSize,
  })
})

/** 本人订单详情 */
ordersRouter.get('/:id', async (req, res) => {
  const order = await getOwnedOrder(res.locals.uid as number, req.params.id)
  if (!order) return res.status(404).json({ errors: ['订单不存在'] })
  res.json({ order })
})

/** 模拟支付：pending → paid（幂等，已支付直接返回成功） */
ordersRouter.post('/:id/pay', async (req, res) => {
  const uid = res.locals.uid as number
  const order = await getOwnedOrder(uid, req.params.id)
  if (!order) return res.status(404).json({ errors: ['订单不存在'] })
  if (order.status === 'paid') return res.json({ order })
  if (order.status !== 'pending') return res.status(400).json({ errors: ['当前订单状态不可支付'] })

  const changed = await getDb().order.updateMany({
    where: { id: entityId(order.id), user_id: entityId(uid), status: 'pending' },
    data: { status: 'paid', paid_at: databaseNow(), updated_at: databaseNow() },
  })
  if (changed.count === 0) {
    const current = await getOwnedOrder(uid, order.id)
    if (current?.status === 'paid') return res.json({ order: current })
    return res.status(400).json({ errors: ['当前订单状态不可支付'] })
  }
  res.json({ order: await getOwnedOrder(uid, order.id) })
})

/** 取消订单：仅待支付可取消，条件认领后在同一事务内回补库存 */
ordersRouter.post('/:id/cancel', async (req, res) => {
  const uid = res.locals.uid as number
  const order = await getOwnedOrder(uid, req.params.id)
  if (!order) return res.status(404).json({ errors: ['订单不存在'] })
  if (order.status !== 'pending') return res.status(400).json({ errors: ['当前订单状态不可取消'] })

  const reason = String((req.body as Record<string, unknown> | null)?.reason ?? '').trim() || '用户取消'
  const claimed = await inTransaction(async () => {
    const changed = await getDb().order.updateMany({
      where: { id: entityId(order.id), user_id: entityId(uid), status: 'pending' },
      data: { status: 'cancelled' },
    })
    if (changed.count === 0) return false
    await cancelOrderAndRestock(order.id, reason, `user:${uid}`)
    return true
  })
  if (!claimed) return res.status(400).json({ errors: ['当前订单状态不可取消'] })
  res.json({ order: await getOwnedOrder(uid, order.id) })
})

/** 本人订单刷新快递轨迹；归属校验与第三方查询缓存均在服务端执行 */
ordersRouter.post('/:id/shipment/refresh', trackingRefreshRateLimit, async (req, res) => {
  const uid = res.locals.uid as number
  const order = await getOwnedOrder(uid, String(req.params.id))
  if (!order) return res.status(404).json({ errors: ['订单不存在'] })
  if (!order.shipment) return res.status(400).json({ errors: ['订单尚未发货，暂无快递信息'] })
  try {
    const result = await refreshShipmentTracking(order.shipment.id, uid)
    res.json({ ...result, order: await getOwnedOrder(uid, order.id) })
  }
  catch (error) {
    if (error instanceof ShippingIntegrationError) {
      return res.status(error.statusCode).json({ errors: [error.message] })
    }
    throw error
  }
})

/** 确认收货：shipped → completed */
ordersRouter.post('/:id/confirm', async (req, res) => {
  const uid = res.locals.uid as number
  const order = await getOwnedOrder(uid, req.params.id)
  if (!order) return res.status(404).json({ errors: ['订单不存在'] })
  if (order.status !== 'shipped') return res.status(400).json({ errors: ['当前订单状态不可确认收货'] })

  const changed = await getDb().order.updateMany({
    where: { id: entityId(order.id), user_id: entityId(uid), status: 'shipped' },
    data: { status: 'completed', completed_at: databaseNow(), updated_at: databaseNow() },
  })
  if (changed.count === 0) return res.status(400).json({ errors: ['当前订单状态不可确认收货'] })
  res.json({ order: await getOwnedOrder(uid, order.id) })
})
