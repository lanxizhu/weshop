import { Router } from 'express'
import type { Address, Order, OrderItem, OrderStatus } from '@weshop/shared'
import { requireAuth } from '../auth.js'
import { ORDER_TIMEOUT_SECONDS } from '../config.js'
import {
  databaseNow,
  entityId,
  getDb,
  syncProductDerivedFields,
  toApi,
  writeStockLog,
} from '../db.js'
import type { EntityId } from '../database.js'
import type { Order as OrderRow, Prisma, Shipment as ShipmentRow } from '../generated/prisma/client.js'
import { setOperationError } from '../operation-context.js'
import { BusinessError } from '../operation-error.js'
import {
  auditRoute,
  inOperationTransaction,
  recordOperation,
  recordOperationBestEffort,
  runAuditedSystemOperation,
} from '../operation-log.js'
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

/** 状态迁移先锁本人订单，保证并发支付等场景读到最新状态而非旧事务快照。 */
async function lockOwnedOrder(uid: number, id: EntityId): Promise<void> {
  const rows = await getDb().$queryRaw<Array<{ id: bigint }>>`
    SELECT id
    FROM orders
    WHERE id = ${entityId(id)} AND user_id = ${entityId(uid)}
    LIMIT 1 FOR UPDATE
  `
  if (rows.length === 0) throw new BusinessError(404, 'not_found', '订单不存在')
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

/** 关闭超时未支付订单并回补库存；每个订单使用独立 system 操作上下文 */
export async function closeExpiredOrders(): Promise<number> {
  const cutoff = new Date(databaseNow().getTime() - ORDER_TIMEOUT_SECONDS * 1000)
  const expired = await getDb().order.findMany({
    where: { status: 'pending', created_at: { lte: cutoff } },
    select: { id: true, order_no: true },
    orderBy: { id: 'asc' },
  })
  let closed = 0
  for (const { id, order_no: orderNo } of expired) {
    const changed = await runAuditedSystemOperation({
      name: 'order-timeout',
      module: 'order',
      action: 'cancel',
      target: { type: 'order', id, name: orderNo },
    }, () => inOperationTransaction(async () => {
      // 条件认领保证重复扫描或并发实例不会重复回补；未认领不写成功事件。
      const claimed = await getDb().order.updateMany({
        where: { id, status: 'pending' },
        data: { status: 'cancelled' },
      })
      if (claimed.count === 0) return false
      await cancelOrderAndRestock(id, '超时未支付，系统自动取消', 'system:order-timeout')
      await recordOperation({
        result: 'success',
        target: { type: 'order', id, name: orderNo },
        changes: [{ field: 'status', before: 'pending', after: 'cancelled' }],
        metadata: { reason_code: 'order_timeout', order_id: Number(id) },
      })
      return true
    }))
    if (changed) closed += 1
  }
  return closed
}

/** 下单：事务内校验、扣库存、写快照/流水、清理购物车并预写成功审计 */
ordersRouter.post('/', auditRoute('order', 'create'), async (req, res) => {
  const uid = res.locals.uid as number
  const result = validateOrderCreate(req.body)
  if (result.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: result.errors })
  }

  const { source, address_id, remark } = result.value
  const order = await inOperationTransaction(async () => {
    const addressRow = await getDb().address.findFirst({
      where: { id: entityId(address_id), user_id: entityId(uid) },
    })
    if (!addressRow) throw new BusinessError(400, 'not_found', '收货地址不存在')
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
      if (rows.length !== source.item_ids.length) {
        throw new BusinessError(400, 'not_found', '购物车选中项不存在，请刷新购物车')
      }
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
      if (!sku) throw new BusinessError(400, 'not_found', '商品规格不存在，请刷新后重试')
      if (sku.product.status !== 'on') {
        throw new BusinessError(400, 'invalid_state', `商品已下架：${sku.product.name}`)
      }
      const deducted = await getDb().productSku.updateMany({
        where: {
          id: entityId(line.sku_id),
          product_id: entityId(line.product_id),
          stock: { gte: line.quantity },
        },
        data: { stock: { decrement: line.quantity }, updated_at: databaseNow() },
      })
      if (deducted.count === 0) {
        throw new BusinessError(400, 'out_of_stock', `库存不足：${sku.product.name}（${sku.name}）`)
      }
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
    const totalAmount = Math.round(total * 100) / 100
    await getDb().order.update({
      where: { id: created.id },
      data: { total_amount: totalAmount },
    })
    const order = (await getOwnedOrder(uid, created.id))!
    await recordOperation({
      result: 'success',
      target: { type: 'order', id: created.id, name: orderNo },
      changes: [{ field: 'status', before: null, after: 'pending' }],
      metadata: {
        source: source.type,
        item_count: lines.length,
        total_quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
        total_amount: totalAmount,
        order_id: Number(created.id),
      },
    })
    return order
  })
  // 不使用通配 catch 改写异常：BusinessError 返回原业务响应，未知异常交全局 500。
  res.status(201).json({ order })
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

/** 模拟支付：pending → paid；首次迁移和并发/重放 noop 都写事务内成功审计 */
ordersRouter.post('/:id/pay', auditRoute('order', 'pay', { type: 'order', idParam: 'id' }), async (req, res) => {
  const uid = res.locals.uid as number
  const order = await inOperationTransaction(async () => {
    await lockOwnedOrder(uid, req.params.id)
    const existing = (await getOwnedOrder(uid, req.params.id))!
    const target = { type: 'order', id: existing.id, name: existing.order_no }
    if (existing.status === 'paid') {
      await recordOperation({
        result: 'success',
        target,
        changes: [],
        metadata: { noop: true, order_id: existing.id },
      })
      return existing
    }
    if (existing.status !== 'pending') {
      throw new BusinessError(400, 'invalid_state', '当前订单状态不可支付')
    }

    const changed = await getDb().order.updateMany({
      where: { id: entityId(existing.id), user_id: entityId(uid), status: 'pending' },
      data: { status: 'paid', paid_at: databaseNow(), updated_at: databaseNow() },
    })
    if (changed.count === 0) {
      const current = await getOwnedOrder(uid, existing.id)
      if (current?.status === 'paid') {
        await recordOperation({
          result: 'success',
          target: { type: 'order', id: current.id, name: current.order_no },
          changes: [],
          metadata: { noop: true, order_id: current.id },
        })
        return current
      }
      throw new BusinessError(400, 'invalid_state', '当前订单状态不可支付')
    }

    const paid = (await getOwnedOrder(uid, existing.id))!
    await recordOperation({
      result: 'success',
      target,
      changes: [{ field: 'status', before: 'pending', after: 'paid' }],
      metadata: { noop: false, order_id: existing.id },
    })
    return paid
  })
  res.json({ order })
})

/** 取消订单：锁定并校验待支付状态，在同一事务内回补库存与记录审计 */
ordersRouter.post('/:id/cancel', auditRoute('order', 'cancel', { type: 'order', idParam: 'id' }), async (req, res) => {
  const uid = res.locals.uid as number
  const reason = String((req.body as Record<string, unknown> | null)?.reason ?? '').trim() || '用户取消'
  if (reason.length > 500) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['取消原因不能超过 500 字'] })
  }
  const order = await inOperationTransaction(async () => {
    await lockOwnedOrder(uid, req.params.id)
    const existing = (await getOwnedOrder(uid, req.params.id))!
    if (existing.status !== 'pending') {
      throw new BusinessError(400, 'invalid_state', '当前订单状态不可取消')
    }
    const changed = await getDb().order.updateMany({
      where: { id: entityId(existing.id), user_id: entityId(uid), status: 'pending' },
      data: { status: 'cancelled' },
    })
    if (changed.count === 0) throw new BusinessError(400, 'invalid_state', '当前订单状态不可取消')
    await cancelOrderAndRestock(existing.id, reason, `user:${uid}`)
    await recordOperation({
      result: 'success',
      target: { type: 'order', id: existing.id, name: existing.order_no },
      changes: [{ field: 'status', before: 'pending', after: 'cancelled' }],
      metadata: { reason_code: 'user_cancel', order_id: existing.id },
    })
    return (await getOwnedOrder(uid, existing.id))!
  })
  res.json({ order })
})

/** 本人订单刷新快递轨迹；外部查询不可回滚，审计尽力写入且不改变真实响应 */
ordersRouter.post(
  '/:id/shipment/refresh',
  trackingRefreshRateLimit,
  auditRoute('shipment', 'refresh', { type: 'order', idParam: 'id' }),
  async (req, res) => {
    const uid = res.locals.uid as number
    const order = await getOwnedOrder(uid, String(req.params.id))
    if (!order) {
      setOperationError('not_found')
      return res.status(404).json({ errors: ['订单不存在'] })
    }
    const shipment = order.shipment
    if (!shipment) {
      setOperationError('invalid_state')
      return res.status(400).json({ errors: ['订单尚未发货，暂无快递信息'] })
    }
    const target = { type: 'shipment', id: shipment.id, name: order.order_no }
    const metadata = {
      shipment_id: shipment.id,
      order_id: order.id,
      carrier_code: shipment.carrier_code,
    }
    try {
      const result = await refreshShipmentTracking(shipment.id, uid)
      const current = (await getOwnedOrder(uid, order.id))!
      const trackState = current.shipment?.track_state ?? shipment.track_state
      await recordOperationBestEffort({
        result: 'success',
        target,
        changes: [{ field: 'track_state', before: shipment.track_state, after: trackState }],
        metadata: { ...metadata, refreshed: result.refreshed, track_state: trackState },
      })
      res.json({ ...result, order: current })
    }
    catch (error) {
      const errorCode = error instanceof ShippingIntegrationError
        ? error.statusCode === 502 ? 'upstream_error' : error.statusCode === 404 ? 'not_found' : 'invalid_state'
        : 'internal_error'
      await recordOperationBestEffort({ result: 'failure', target, metadata, errorCode })
      if (error instanceof ShippingIntegrationError) {
        return res.status(error.statusCode).json({ errors: [error.message] })
      }
      throw error
    }
  },
)

/** 确认收货：shipped → completed，锁读状态并在同事务内写审计 */
ordersRouter.post('/:id/confirm', auditRoute('order', 'confirm', { type: 'order', idParam: 'id' }), async (req, res) => {
  const uid = res.locals.uid as number
  const order = await inOperationTransaction(async () => {
    await lockOwnedOrder(uid, req.params.id)
    const existing = (await getOwnedOrder(uid, req.params.id))!
    if (existing.status !== 'shipped') {
      throw new BusinessError(400, 'invalid_state', '当前订单状态不可确认收货')
    }

    const completedAt = databaseNow()
    const changed = await getDb().order.updateMany({
      where: { id: entityId(existing.id), user_id: entityId(uid), status: 'shipped' },
      data: { status: 'completed', completed_at: completedAt, updated_at: completedAt },
    })
    if (changed.count === 0) throw new BusinessError(400, 'invalid_state', '当前订单状态不可确认收货')
    await recordOperation({
      result: 'success',
      target: { type: 'order', id: existing.id, name: existing.order_no },
      changes: [
        { field: 'status', before: 'shipped', after: 'completed' },
        { field: 'completed_at', before: null, after: toApi(completedAt) },
      ],
      metadata: { order_id: existing.id, noop: false },
    })
    return (await getOwnedOrder(uid, existing.id))!
  })
  res.json({ order })
})
