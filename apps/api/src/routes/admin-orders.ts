import { Router } from 'express'
import type { AdminOrder, OrderStatus } from '@weshop/shared'
import { SHIPPING_CARRIERS } from '@weshop/shared'
import { databaseNow, entityId, getDb, toApi } from '../db.js'
import type { Order as OrderRow, Prisma, Shipment as ShipmentRow } from '../generated/prisma/client.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { escapeCsvCell } from '../utils/csv.js'
import { isUniqueConstraintError } from '../utils/prisma-error.js'
import { validateShipment } from '../validate.js'
import { cancelOrderAndRestock, getOrderItems, getOrderItemsForOrders } from './orders.js'

// 鉴权由 app.ts 挂载点的 requireAdmin 统一处理
export const adminOrdersRouter = Router()

const ORDER_STATUSES: OrderStatus[] = ['pending', 'paid', 'shipped', 'completed', 'cancelled']

type OrderWithUser = OrderRow & { user: { nick_name: string }, shipment: ShipmentRow | null }

function withoutUser(row: OrderWithUser): Omit<AdminOrder, 'items'> {
  const { user, ...order } = row
  return { ...toApi(order), nick_name: user.nick_name } as Omit<AdminOrder, 'items'>
}

async function getAdminOrder(id: number | string | bigint): Promise<AdminOrder | undefined> {
  const order = await getDb().order.findUnique({
    where: { id: entityId(id) },
    include: {
      user: { select: { nick_name: true } },
      shipment: { include: { tracks: { orderBy: { sort_order: 'asc' } } } },
    },
  })
  return order ? { ...withoutUser(order), items: await getOrderItems(order.id) } : undefined
}

function buildOrderFilter(query: { status?: unknown, keyword?: unknown }): Prisma.OrderWhereInput {
  const status = String(query.status ?? 'all')
  const keyword = String(query.keyword ?? '').trim()
  const where: Prisma.OrderWhereInput = {}
  if (status !== 'all' && ORDER_STATUSES.includes(status as OrderStatus)) where.status = status
  if (keyword) {
    where.OR = [
      { order_no: { contains: keyword } },
      { receiver: { contains: keyword } },
    ]
  }
  return where
}

const STATUS_LABELS: Record<OrderStatus, string> = {
  pending: '待支付',
  paid: '待发货',
  shipped: '待收货',
  completed: '已完成',
  cancelled: '已取消',
}

/** 订单列表：状态筛选 + 关键词（订单号/收货人）+ 分页 */
adminOrdersRouter.get('/', async (req, res) => {
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '10'), 10) || 10))
  const where = buildOrderFilter(req.query)
  const include = { user: { select: { nick_name: true } }, shipment: true } as const

  const [total, rows] = await Promise.all([
    getDb().order.count({ where }),
    getDb().order.findMany({
      where,
      include,
      orderBy: { id: 'desc' },
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
  ])
  const itemsByOrder = await getOrderItemsForOrders(rows.map((order) => order.id))
  res.json({
    orders: rows.map((order) => ({ ...withoutUser(order), items: itemsByOrder.get(Number(order.id)) ?? [] })),
    total,
    page,
    pageSize,
  })
})

/** 导出当前过滤条件下的订单为 CSV（带 BOM，Excel 打开不乱码；最多 5000 条） */
adminOrdersRouter.get('/export.csv', auditRoute('order', 'export'), async (req, res) => {
  const where = buildOrderFilter(req.query)
  const rows = await getDb().order.findMany({
    where,
    include: { user: { select: { nick_name: true } }, shipment: true },
    orderBy: { id: 'desc' },
    take: 5000,
  })

  const escape = escapeCsvCell
  const itemsByOrder = await getOrderItemsForOrders(rows.map((order) => order.id))
  const header = '订单号,买家昵称,收货人,电话,收货地址,商品摘要,件数,金额,状态,快递公司,运单号,备注,下单时间,支付时间,发货时间,完成时间,取消原因'
  const lines = rows.map((row) => {
    const order = withoutUser(row)
    const items = itemsByOrder.get(order.id) ?? []
    const summary = items.map((item) => item.sku_name ? `${item.product_name}[${item.sku_name}] x${item.quantity}` : item.product_name).join('; ')
    const quantity = items.reduce((sum, item) => sum + item.quantity, 0)
    return [
      escape(order.order_no),
      escape(order.nick_name),
      escape(order.receiver),
      escape(order.phone),
      escape(`${order.province}${order.city}${order.district}${order.detail}`),
      escape(summary),
      quantity,
      order.total_amount,
      escape(STATUS_LABELS[order.status] ?? order.status),
      escape(order.shipment?.carrier_name ?? ''),
      escape(order.shipment?.tracking_no ?? ''),
      escape(order.remark),
      escape(order.created_at),
      escape(order.paid_at),
      escape(order.shipped_at),
      escape(order.completed_at),
      escape(order.cancel_reason),
    ].join(',')
  })
  const csv = `\uFEFF${header}\n${lines.join('\n')}\n`

  await recordOperation({ result: 'success', metadata: { row_count: rows.length } })
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', 'attachment; filename="orders.csv"')
  res.send(csv)
})

/** 订单详情（含明细与买家信息） */
adminOrdersRouter.get('/:id', async (req, res) => {
  const order = await getAdminOrder(req.params.id)
  if (!order) return res.status(404).json({ errors: ['订单不存在'] })
  res.json({ order })
})

/** 发货：快递录单、paid → shipped 与成功审计同事务提交，一笔订单仅允许一个包裹 */
adminOrdersRouter.post('/:id/ship', auditRoute('order', 'ship', { type: 'order', idParam: 'id' }), async (req, res) => {
  const result = validateShipment(req.body)
  if (result.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: result.errors })
  }
  const order = await getDb().order.findUnique({
    where: { id: entityId(req.params.id) },
    select: { id: true, status: true, order_no: true },
  })
  if (!order) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['订单不存在'] })
  }
  if (order.status !== 'paid') {
    setOperationError('invalid_state')
    return res.status(400).json({ errors: ['仅待发货订单可发货'] })
  }

  const { carrier_code, tracking_no } = result.value
  const carrier = SHIPPING_CARRIERS.find(item => item.code === carrier_code)!
  const shippedAt = databaseNow()
  try {
    const claimed = await inOperationTransaction(async () => {
      const changed = await getDb().order.updateMany({
        where: { id: order.id, status: 'paid' },
        data: { status: 'shipped', shipped_at: shippedAt, updated_at: shippedAt },
      })
      if (changed.count === 0) return false
      const shipment = await getDb().shipment.create({
        data: {
          order_id: order.id,
          carrier_code,
          carrier_name: carrier.name,
          tracking_no,
          created_at: shippedAt,
          updated_at: shippedAt,
        },
      })
      await recordOperation({
        result: 'success',
        target: { type: 'order', id: order.id, name: order.order_no },
        changes: [{ field: 'status', before: 'paid', after: 'shipped' }],
        metadata: {
          order_id: Number(order.id),
          shipment_id: Number(shipment.id),
          carrier_code,
          stock_change_count: 0,
        },
      })
      return true
    })
    if (!claimed) {
      setOperationError('invalid_state')
      return res.status(400).json({ errors: ['仅待发货订单可发货'] })
    }
  }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      setOperationError('conflict')
      return res.status(400).json({ errors: ['该订单已录单，或相同快递公司与运单号已被使用'] })
    }
    throw error
  }
  res.json({ order: await getAdminOrder(order.id) })
})

/** 商家取消：pending/paid → cancelled，条件认领后在同一事务内回补库存并写审计 */
adminOrdersRouter.post('/:id/cancel', auditRoute('order', 'cancel', { type: 'order', idParam: 'id' }), async (req, res) => {
  const order = await getAdminOrder(req.params.id)
  if (!order) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['订单不存在'] })
  }
  if (order.status !== 'pending' && order.status !== 'paid') {
    setOperationError('invalid_state')
    return res.status(400).json({ errors: ['当前订单状态不可取消'] })
  }

  const reason = String((req.body as Record<string, unknown> | null)?.reason ?? '').trim() || '商家取消'
  if (reason.length > 500) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['取消原因不能超过 500 字'] })
  }
  const previousStatus = order.status
  const claimed = await inOperationTransaction(async () => {
    const changed = await getDb().order.updateMany({
      where: { id: entityId(order.id), status: { in: ['pending', 'paid'] } },
      data: { status: 'cancelled' },
    })
    if (changed.count === 0) return false
    await cancelOrderAndRestock(order.id, reason, `admin:${res.locals.adminId}`)
    await recordOperation({
      result: 'success',
      target: { type: 'order', id: order.id, name: order.order_no },
      changes: [{ field: 'status', before: previousStatus, after: 'cancelled' }],
      metadata: { reason_code: 'merchant_cancel', order_id: order.id },
    })
    return true
  })
  if (!claimed) {
    setOperationError('invalid_state')
    return res.status(400).json({ errors: ['当前订单状态不可取消'] })
  }
  res.json({ order: await getAdminOrder(order.id) })
})
