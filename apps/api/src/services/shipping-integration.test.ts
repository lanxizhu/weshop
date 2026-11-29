import { beforeEach, describe, expect, it, vi } from 'vitest'
import { databaseNow, getDb, inTransaction } from '../db.js'
import {
  hasKuaidi100Credentials,
  Kuaidi100Error,
  queryKuaidi100,
} from './kuaidi100.js'
import { refreshShipmentTracking } from './shipping-integration.js'

vi.mock('../db.js', () => ({
  databaseNow: vi.fn(),
  entityId: (value: number | string | bigint) => BigInt(value),
  getDb: vi.fn(),
  inTransaction: vi.fn(),
  toApi: (value: unknown) => value instanceof Date ? value.toISOString() : value,
}))

vi.mock('./kuaidi100.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./kuaidi100.js')>()
  return {
    ...actual,
    hasKuaidi100Credentials: vi.fn(() => true),
    queryKuaidi100: vi.fn(),
  }
})

const integrationFindUnique = vi.fn()
const shipmentFindFirst = vi.fn()
const shipmentUpdateMany = vi.fn()
const shipmentUpdate = vi.fn()
const trackDeleteMany = vi.fn()
const trackCreateMany = vi.fn()

const db = {
  shippingIntegration: { findUnique: integrationFindUnique },
  shipment: {
    findFirst: shipmentFindFirst,
    updateMany: shipmentUpdateMany,
    update: shipmentUpdate,
  },
  shipmentTrack: {
    deleteMany: trackDeleteMany,
    createMany: trackCreateMany,
  },
}

const shipment = {
  id: 1n,
  carrier_code: 'yto',
  tracking_no: 'YT123456789',
  order: { phone: '13800138000', province: '浙江省', city: '杭州市', district: '西湖区' },
}

describe('refreshShipmentTracking', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(getDb).mockReturnValue(db as never)
    vi.mocked(hasKuaidi100Credentials).mockReturnValue(true)
    vi.mocked(databaseNow).mockReturnValue(new Date('2026-11-27T08:00:00.000Z'))
    vi.mocked(inTransaction).mockImplementation(async callback => callback())
    integrationFindUnique.mockResolvedValue({ enabled: true, cache_seconds: 1800, updated_at: new Date() })
    shipmentFindFirst.mockResolvedValue(shipment)
    shipmentUpdateMany.mockResolvedValue({ count: 1 })
    shipmentUpdate.mockResolvedValue({})
    trackDeleteMany.mockResolvedValue({ count: 0 })
    trackCreateMany.mockResolvedValue({ count: 1 })
  })

  it('查询成功后事务性替换轨迹并保存同步状态', async () => {
    vi.mocked(queryKuaidi100).mockResolvedValue({
      state: '0',
      tracks: [{
        time: '2026-11-27 10:00:00',
        ftime: '2026-11-27 10:00:00',
        context: '快件运输中',
        status: '在途',
        status_code: '0',
        location: '杭州市',
      }],
    })

    await expect(refreshShipmentTracking(1, 42)).resolves.toEqual({ refreshed: true })
    expect(shipmentFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ order: { user_id: 42n } }),
    }))
    expect(queryKuaidi100).toHaveBeenCalledWith({
      carrierCode: 'yto',
      trackingNo: 'YT123456789',
      phone: '13800138000',
      destination: '浙江省杭州市西湖区',
    })
    expect(trackDeleteMany).toHaveBeenCalledWith({ where: { shipment_id: 1n } })
    expect(trackCreateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ shipment_id: 1n, context: '快件运输中', sort_order: 0 })],
    }))
    expect(shipmentUpdateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ carrier_code: 'yto', tracking_no: 'YT123456789' }),
      data: expect.objectContaining({ track_state: '0', track_error: '' }),
    }))
  })

  it('缓存认领失败时直接读取旧数据，不重复调用第三方', async () => {
    shipmentUpdateMany.mockResolvedValue({ count: 0 })
    await expect(refreshShipmentTracking(1)).resolves.toEqual({ refreshed: false })
    expect(queryKuaidi100).not.toHaveBeenCalled()
    expect(trackDeleteMany).not.toHaveBeenCalled()
  })

  it('查询途中运单被修正时丢弃旧响应', async () => {
    shipmentUpdateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
    vi.mocked(queryKuaidi100).mockResolvedValue({ state: '0', tracks: [] })

    await expect(refreshShipmentTracking(1)).resolves.toEqual({ refreshed: false })
    expect(trackDeleteMany).not.toHaveBeenCalled()
    expect(trackCreateMany).not.toHaveBeenCalled()
    expect(shipmentUpdate).not.toHaveBeenCalled()
  })

  it('第三方失败时保留旧轨迹并记录公开错误', async () => {
    vi.mocked(queryKuaidi100).mockRejectedValue(new Kuaidi100Error('快递100查询失败：测试错误'))
    const promise = refreshShipmentTracking(1)
    await expect(promise).rejects.toMatchObject({
      message: '快递100查询失败：测试错误',
      statusCode: 502,
    })
    expect(trackDeleteMany).not.toHaveBeenCalled()
    expect(trackCreateMany).not.toHaveBeenCalled()
    expect(shipmentUpdateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 1n, carrier_code: 'yto', tracking_no: 'YT123456789' }),
      data: { track_error: '快递100查询失败：测试错误' },
    }))
  })

  it('对接停用时不读取运单也不调用第三方', async () => {
    integrationFindUnique.mockResolvedValue({ enabled: false, cache_seconds: 1800 })
    await expect(refreshShipmentTracking(1)).rejects.toMatchObject({
      message: '快递100对接尚未启用',
      statusCode: 400,
    })
    expect(shipmentFindFirst).not.toHaveBeenCalled()
    expect(queryKuaidi100).not.toHaveBeenCalled()
  })
})
