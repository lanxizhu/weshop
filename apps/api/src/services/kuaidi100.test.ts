import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { SHIPPING_CARRIERS } from '@weshop/shared'
import {
  buildKuaidi100Request,
  KUAIDI100_ENDPOINT,
  Kuaidi100Error,
  parseKuaidi100Response,
} from './kuaidi100.js'

const credentials = { customer: 'test-customer', key: 'test-secret-key' }

describe('buildKuaidi100Request', () => {
  it('按官方协议生成签名、表单和公司编码', () => {
    const request = buildKuaidi100Request({
      carrierCode: 'sf',
      trackingNo: 'SF123456789',
      phone: '13800138000',
      destination: '浙江省杭州市西湖区',
    }, credentials)
    const expectedParam = JSON.stringify({
      com: 'shunfeng',
      num: 'SF123456789',
      phone: '13800138000',
      to: '浙江省杭州市西湖区',
      resultv2: '4',
      show: '0',
      order: 'desc',
      lang: 'zh',
    })
    const expectedSign = createHash('md5')
      .update(expectedParam + credentials.key + credentials.customer)
      .digest('hex')
      .toUpperCase()

    expect(request.url).toBe(KUAIDI100_ENDPOINT)
    expect(request.param).toBe(expectedParam)
    expect(request.body.get('customer')).toBe(credentials.customer)
    expect(request.body.get('sign')).toBe(expectedSign)
    expect(request.body.get('param')).toBe(expectedParam)
    expect(request.body.toString()).not.toContain(credentials.key)
  })

  it('使用官方下载编码表中的全部内置承运商映射', () => {
    expect(SHIPPING_CARRIERS.map(carrier => carrier.kuaidi100_code)).toEqual([
      'shunfeng',
      'jd',
      'zhongtong',
      'yuantong',
      'shentong',
      'yunda',
      'jtexpress',
      'ems',
      'youzhengguonei',
      'debangkuaidi',
    ])
  })

  it('顺丰和中通缺少电话时拒绝发起查询', () => {
    for (const carrierCode of ['sf', 'zto']) {
      expect(() => buildKuaidi100Request({
        carrierCode,
        trackingNo: 'ABC123456',
        phone: '',
        destination: '',
      }, credentials)).toThrow('顺丰或中通轨迹查询需要收件人联系电话')
    }
  })

  it('查询前校验官方单号长度与承运商', () => {
    expect(() => buildKuaidi100Request({
      carrierCode: 'yto', trackingNo: 'A1234', phone: '', destination: '',
    }, credentials)).toThrow('运单号长度不符合快递100查询要求（6~32 位）')
    expect(() => buildKuaidi100Request({
      carrierCode: 'unknown', trackingNo: 'A123456', phone: '', destination: '',
    }, credentials)).toThrow(Kuaidi100Error)
  })
})

describe('parseKuaidi100Response', () => {
  it('规范化成功响应中的轨迹与状态', () => {
    const result = parseKuaidi100Response({
      status: '200',
      state: 0,
      data: [{
        time: '2026-11-27 10:00:00',
        ftime: '2026-11-27 10:00:00',
        context: '快件已发出',
        status: '在途',
        statusCode: 0,
        location: '浙江省,杭州市',
        extra: 'ignored',
      }],
    })
    expect(result).toEqual({
      state: '0',
      tracks: [{
        time: '2026-11-27 10:00:00',
        ftime: '2026-11-27 10:00:00',
        context: '快件已发出',
        status: '在途',
        status_code: '0',
        location: '浙江省,杭州市',
      }],
    })
  })

  it('第三方业务错误仅抛出清理后的公开原因', () => {
    expect(() => parseKuaidi100Response({ returnCode: '400', message: '找不到对应公司\u0000' }))
      .toThrow('快递100查询失败：找不到对应公司')
  })

  it('拒绝畸形响应和缺少轨迹的成功响应', () => {
    expect(() => parseKuaidi100Response('not-json')).toThrow('快递100返回了无法识别的数据')
    expect(() => parseKuaidi100Response({ status: '200', state: '0' })).toThrow('快递100响应缺少轨迹数据')
  })
})
