import { Router } from 'express'
import type { AdminShipment, OperationChange } from '@weshop/shared'
import { SHIPPING_CARRIERS } from '@weshop/shared'
import { databaseNow, entityId, getDb, toApi } from '../db.js'
import type { Order as OrderRow, Prisma, Shipment as ShipmentRow, ShipmentTrack as ShipmentTrackRow } from '../generated/prisma/client.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, inOperationTransaction, recordOperation, recordOperationBestEffort } from '../operation-log.js'
import { trackingRefreshRateLimit } from '../rate-limit.js'
import { refreshShipmentTracking, ShippingIntegrationError } from '../services/shipping-integration.js'
import { isUniqueConstraintError } from '../utils/prisma-error.js'
import { validateShipment } from '../validate.js'

// 鉴权由 app.ts 挂载点的 requireAdmin 统一处理
export const adminShipmentsRouter = Router()

const shipmentInclude = {
  order: { include: { user: { select: { nick_name: true } } } },
} as const

type ShipmentWithOrder = ShipmentRow & {
  order: OrderRow & { user: { nick_name: string } }
  tracks?: ShipmentTrackRow[]
}

const shipmentDetailInclude = {
  ...shipmentInclude,
  tracks: { orderBy: { sort_order: 'asc' } },
} as const

function toAdminShipment(row: ShipmentWithOrder): AdminShipment {
  const { order, ...shipment } = row
  return {
    ...toApi(shipment),
    order_no: order.order_no,
    order_status: order.status,
    nick_name: order.user.nick_name,
    receiver: order.receiver,
    phone: order.phone,
    shipped_at: toApi(order.shipped_at),
  } as AdminShipment
}

async function getAdminShipment(id: number | string | bigint): Promise<AdminShipment | undefined> {
  const shipment = await getDb().shipment.findUnique({
    where: { id: entityId(id) },
    include: shipmentDetailInclude,
  })
  return shipment ? toAdminShipment(shipment) : undefined
}

/** 快递列表：按运单号、订单号、收货人、买家或承运商搜索 */
adminShipmentsRouter.get('/', async (req, res) => {
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '10'), 10) || 10))
  const keyword = String(req.query.keyword ?? '').trim()
  const where: Prisma.ShipmentWhereInput = keyword
    ? {
        OR: [
          { tracking_no: { contains: keyword } },
          { carrier_name: { contains: keyword } },
          { order: { order_no: { contains: keyword } } },
          { order: { receiver: { contains: keyword } } },
          { order: { user: { nick_name: { contains: keyword } } } },
        ],
      }
    : {}

  const [total, rows] = await Promise.all([
    getDb().shipment.count({ where }),
    getDb().shipment.findMany({
      where,
      include: shipmentInclude,
      orderBy: { id: 'desc' },
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
  ])
  res.json({ shipments: rows.map(toAdminShipment), total, page, pageSize })
})

/** 刷新真实轨迹；缓存期内返回已保存节点，不重复调用第三方 */
adminShipmentsRouter.post(
  '/:id/refresh',
  auditRoute('shipment', 'refresh', { type: 'shipment', idParam: 'id' }),
  trackingRefreshRateLimit,
  async (req, res) => {
    try {
      const result = await refreshShipmentTracking(String(req.params.id))
      // 第三方调用与轨迹保存无法纳入本地审计事务，审计失败仍返回真实刷新结果
      // 先固定业务结果，后续响应查询异常不能把已完成的刷新改记为失败
      await recordOperationBestEffort({
        result: 'success',
        target: { type: 'shipment', id: String(req.params.id) },
        metadata: { refreshed: result.refreshed },
      })
      res.json({ ...result, shipment: await getAdminShipment(String(req.params.id)) })
    }
    catch (error) {
      if (error instanceof ShippingIntegrationError) {
        setOperationError(error.statusCode === 404 ? 'not_found' : error.statusCode === 502 ? 'upstream_error' : 'invalid_state')
        return res.status(error.statusCode).json({ errors: [error.message] })
      }
      throw error
    }
  },
)

/** 快递详情及关联订单摘要 */
adminShipmentsRouter.get('/:id', async (req, res) => {
  const shipment = await getAdminShipment(req.params.id)
  if (!shipment) return res.status(404).json({ errors: ['快递记录不存在'] })
  res.json({ shipment })
})

/** 修正承运商或运单号；保留原始发货时间，不额外生成包裹 */
adminShipmentsRouter.put(
  '/:id',
  auditRoute('shipment', 'update', { type: 'shipment', idParam: 'id' }),
  async (req, res) => {
    const result = validateShipment(req.body)
    if (result.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: result.errors })
    }
    const id = entityId(req.params.id)
    const { carrier_code, tracking_no } = result.value

    try {
      const updated = await inOperationTransaction(async () => {
        const existing = await getDb().shipment.findUnique({
          where: { id },
          select: {
            order_id: true,
            carrier_code: true,
            tracking_no: true,
            track_state: true,
            order: { select: { order_no: true } },
          },
        })
        if (!existing) return false

        const carrier = SHIPPING_CARRIERS.find(item => item.code === carrier_code)!
        const identityChanged = existing.carrier_code !== carrier_code || existing.tracking_no !== tracking_no
        const updatedAt = databaseNow()
        if (identityChanged) await getDb().shipmentTrack.deleteMany({ where: { shipment_id: id } })
        await getDb().shipment.update({
          where: { id },
          data: {
            carrier_code,
            carrier_name: carrier.name,
            tracking_no,
            ...(identityChanged
              ? { track_state: '', track_queried_at: null, track_synced_at: null, track_error: '' }
              : {}),
            updated_at: updatedAt,
          },
        })
        await getDb().order.update({
          where: { id: existing.order_id },
          data: { updated_at: updatedAt },
        })

        const changes: OperationChange[] = []
        if (existing.carrier_code !== carrier_code) {
          changes.push({ field: 'carrier_code', before: existing.carrier_code, after: carrier_code })
        }
        if (identityChanged && existing.track_state !== '') {
          changes.push({ field: 'track_state', before: existing.track_state, after: '' })
        }
        const changedFields = [
          ...(existing.carrier_code !== carrier_code ? ['carrier_code'] : []),
          ...(existing.tracking_no !== tracking_no ? ['tracking_no'] : []),
        ]
        await recordOperation({
          result: 'success',
          target: { type: 'shipment', id, name: existing.order.order_no },
          changes,
          metadata: { changed_fields: changedFields, noop: !identityChanged },
        })
        return true
      })
      if (!updated) {
        setOperationError('not_found')
        return res.status(404).json({ errors: ['快递记录不存在'] })
      }
    }
    catch (error) {
      if (isUniqueConstraintError(error)) {
        setOperationError('conflict')
        return res.status(400).json({ errors: ['相同快递公司与运单号已关联其他订单'] })
      }
      throw error
    }
    res.json({ shipment: await getAdminShipment(id) })
  },
)
