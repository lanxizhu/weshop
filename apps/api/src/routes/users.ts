import { Router } from 'express'
import type { OperationChange, Order, UserDetail, UserListItem } from '@weshop/shared'
import { databaseNow, entityId, getDb, getUserById, toApi } from '../db.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { validateProfile } from '../validate.js'
import { getOrderItemsForOrders } from './orders.js'

// 鉴权由 app.ts 挂载点的 requireAdmin 统一处理
export const usersRouter = Router()

/** 管理端用户列表（按注册倒序分页，附收货地址数量与全量统计） */
usersRouter.get('/', async (req, res) => {
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '10'), 10) || 10))

  const [total, addressTotal, rows] = await Promise.all([
    getDb().user.count(),
    getDb().address.count(),
    getDb().user.findMany({
      include: { _count: { select: { addresses: true } } },
      orderBy: { id: 'desc' },
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
  ])
  const users: UserListItem[] = rows.map((row) => {
    const { _count, ...user } = row
    return { ...toApi(user), address_count: _count.addresses } as UserListItem
  })
  res.json({ users, total, addressTotal, page, pageSize })
})

/** 用户详情：基础信息 + 地址数 / 订单数 / 累计消费 / 最近下单时间 + 地址列表 */
usersRouter.get('/:id', async (req, res) => {
  const id = entityId(req.params.id)
  const row = await getDb().user.findUnique({
    where: { id },
    include: {
      _count: { select: { addresses: true, orders: true } },
      addresses: { orderBy: [{ is_default: 'desc' }, { id: 'desc' }] },
    },
  })
  if (!row) return res.status(404).json({ errors: ['用户不存在'] })
  const [spent, lastOrder] = await Promise.all([
    getDb().order.aggregate({
      where: { user_id: id, status: { in: ['paid', 'shipped', 'completed'] } },
      _sum: { total_amount: true },
    }),
    getDb().order.findFirst({
      where: { user_id: id },
      select: { created_at: true },
      orderBy: { created_at: 'desc' },
    }),
  ])
  const { _count, addresses, ...user } = row
  const detail: UserDetail = {
    ...toApi(user),
    address_count: _count.addresses,
    order_count: _count.orders,
    total_spent: Number(spent._sum.total_amount ?? 0),
    last_order_at: lastOrder ? toApi(lastOrder.created_at) : null,
  } as UserDetail
  res.json({ user: { ...detail, addresses: toApi(addresses) } })
})

/** 该用户的订单列表（倒序分页，每条带明细） */
usersRouter.get('/:id/orders', async (req, res) => {
  if (!await getUserById(req.params.id)) return res.status(404).json({ errors: ['用户不存在'] })
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '10'), 10) || 10))
  const where = { user_id: entityId(req.params.id) }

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
    orders: rows.map((order) => ({ ...toApi(order), items: itemsByOrder.get(Number(order.id)) ?? [] })) as Order[],
    total,
    page,
    pageSize,
  })
})

/** 管理端修改用户昵称与头像；openid 等账号关联字段不可修改 */
usersRouter.put(
  '/:id/profile',
  auditRoute('user', 'update_profile', { type: 'user', idParam: 'id' }),
  async (req, res) => {
    const parsed = validateProfile(req.body)
    if (parsed.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: parsed.errors })
    }

    const id = entityId(req.params.id)
    const user = await inOperationTransaction(async () => {
      const existing = await getUserById(id)
      if (!existing) return null
      const result = await getDb().user.updateMany({
        where: { id },
        data: { ...parsed.value, updated_at: databaseNow() },
      })
      if (result.count === 0) return null

      const updated = (await getUserById(id))!
      const changes: OperationChange[] = []
      if (parsed.value.nick_name !== undefined && existing.nick_name !== updated.nick_name) {
        changes.push({ field: 'nick_name', before: existing.nick_name, after: updated.nick_name })
      }
      if (parsed.value.avatar_url !== undefined && existing.avatar_url !== updated.avatar_url) {
        changes.push({ field: 'avatar_changed', before: false, after: true })
      }
      await recordOperation({
        result: 'success',
        target: { type: 'user', id: updated.id, name: updated.nick_name },
        changes,
        metadata: { noop: changes.length === 0 },
      })
      return updated
    })
    if (!user) {
      setOperationError('not_found')
      return res.status(404).json({ errors: ['用户不存在'] })
    }
    res.json({ user })
  },
)

/** 禁用 / 恢复用户 */
usersRouter.patch(
  '/:id/status',
  auditRoute('user', 'change_status', { type: 'user', idParam: 'id' }),
  async (req, res) => {
    const status = String((req.body as { status?: unknown })?.status ?? '')
    if (!['normal', 'disabled'].includes(status)) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: ['状态不合法'] })
    }

    const id = entityId(req.params.id)
    const user = await inOperationTransaction(async () => {
      const existing = await getUserById(id)
      if (!existing) return null
      const result = await getDb().user.updateMany({
        where: { id },
        data: { status, updated_at: databaseNow() },
      })
      if (result.count === 0) return null

      const updated = (await getUserById(id))!
      await recordOperation({
        result: 'success',
        target: { type: 'user', id: updated.id, name: updated.nick_name },
        changes: [{ field: 'status', before: existing.status, after: updated.status }],
        metadata: { noop: existing.status === updated.status },
      })
      return updated
    })
    if (!user) {
      setOperationError('not_found')
      return res.status(404).json({ errors: ['用户不存在'] })
    }
    res.json({ user })
  },
)
