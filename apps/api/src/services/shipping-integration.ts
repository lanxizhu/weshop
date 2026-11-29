import type { ShippingIntegration } from '@weshop/shared'
import { DEFAULT_TRACKING_CACHE_SECONDS } from '@weshop/shared'
import { databaseNow, entityId, getDb, inTransaction, toApi } from '../db.js'
import {
  hasKuaidi100Credentials,
  KUAIDI100_ENDPOINT,
  Kuaidi100Error,
  queryKuaidi100,
} from './kuaidi100.js'

export class ShippingIntegrationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 404 | 502 = 400,
  ) {
    super(message)
    this.name = 'ShippingIntegrationError'
  }
}

/** 读取非敏感对接配置；首次访问使用内置关闭状态，不在 GET 中写数据库 */
export async function getShippingIntegration(): Promise<ShippingIntegration> {
  const row = await getDb().shippingIntegration.findUnique({ where: { provider: 'kuaidi100' } })
  return {
    provider: 'kuaidi100',
    provider_name: '快递100',
    endpoint: KUAIDI100_ENDPOINT,
    enabled: row?.enabled ?? false,
    cache_seconds: row?.cache_seconds ?? DEFAULT_TRACKING_CACHE_SECONDS,
    credentials_configured: hasKuaidi100Credentials(),
    updated_at: row ? toApi(row.updated_at) : null,
  }
}

function trackingErrorMessage(error: unknown): string {
  const message = error instanceof Kuaidi100Error ? error.message : '快递100轨迹查询失败'
  return Array.from(message).slice(0, 500).join('')
}

/**
 * 刷新一单一包裹轨迹。track_queried_at 先条件认领，保证多实例并发也不会绕过缓存；
 * 查询失败保留旧轨迹，成功后才事务性替换整批节点。
 */
export async function refreshShipmentTracking(
  shipmentId: number | string | bigint,
  userId?: number,
): Promise<{ refreshed: boolean }> {
  const integration = await getShippingIntegration()
  if (!integration.enabled) throw new ShippingIntegrationError('快递100对接尚未启用')
  if (!integration.credentials_configured) {
    throw new ShippingIntegrationError('请先在服务端配置 KUAIDI100_CUSTOMER 和 KUAIDI100_KEY')
  }

  const shipment = await getDb().shipment.findFirst({
    where: {
      id: entityId(shipmentId),
      ...(userId === undefined ? {} : { order: { user_id: entityId(userId) } }),
    },
    include: {
      order: {
        select: { phone: true, province: true, city: true, district: true },
      },
    },
  })
  if (!shipment) throw new ShippingIntegrationError('快递记录不存在', 404)

  const queriedAt = databaseNow()
  const cutoff = new Date(queriedAt.getTime() - integration.cache_seconds * 1000)
  const claimed = await getDb().shipment.updateMany({
    where: {
      id: shipment.id,
      OR: [{ track_queried_at: null }, { track_queried_at: { lte: cutoff } }],
    },
    data: { track_queried_at: queriedAt, track_error: '' },
  })
  if (claimed.count === 0) return { refreshed: false }

  try {
    const result = await queryKuaidi100({
      carrierCode: shipment.carrier_code,
      trackingNo: shipment.tracking_no,
      phone: shipment.order.phone,
      destination: `${shipment.order.province}${shipment.order.city}${shipment.order.district}`,
    })
    const syncedAt = databaseNow()
    const saved = await inTransaction(async () => {
      // 查询途中若运单已被修正，旧响应必须丢弃，不能挂到新运单上
      const completed = await getDb().shipment.updateMany({
        where: {
          id: shipment.id,
          carrier_code: shipment.carrier_code,
          tracking_no: shipment.tracking_no,
          track_queried_at: queriedAt,
        },
        data: {
          track_state: Array.from(result.state).slice(0, 20).join(''),
          track_synced_at: syncedAt,
          track_error: '',
        },
      })
      if (completed.count === 0) return false
      await getDb().shipmentTrack.deleteMany({ where: { shipment_id: shipment.id } })
      if (result.tracks.length > 0) {
        await getDb().shipmentTrack.createMany({
          data: result.tracks.map((track, sort_order) => ({
            shipment_id: shipment.id,
            ...track,
            sort_order,
            created_at: syncedAt,
          })),
        })
      }
      return true
    })
    return { refreshed: saved }
  }
  catch (error) {
    const message = trackingErrorMessage(error)
    await getDb().shipment.updateMany({
      where: {
        id: shipment.id,
        carrier_code: shipment.carrier_code,
        tracking_no: shipment.tracking_no,
        track_queried_at: queriedAt,
      },
      data: { track_error: message },
    })
    if (error instanceof Kuaidi100Error) throw new ShippingIntegrationError(message, 502)
    throw error
  }
}
