import { createHash } from 'node:crypto'
import { z } from 'zod'
import { SHIPPING_CARRIERS } from '@weshop/shared'
import { KUAIDI100_CUSTOMER, KUAIDI100_KEY } from '../config.js'

export const KUAIDI100_ENDPOINT = 'https://poll.kuaidi100.com/poll/query.do'
const REQUEST_TIMEOUT_MS = 10_000
const MAX_TRACK_EVENTS = 200

export class Kuaidi100Error extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'Kuaidi100Error'
  }
}

export interface Kuaidi100QueryInput {
  carrierCode: string
  trackingNo: string
  phone: string
  destination: string
}

export interface Kuaidi100Credentials {
  customer: string
  key: string
}

export interface Kuaidi100Track {
  time: string
  ftime: string
  context: string
  status: string
  status_code: string
  location: string
}

export interface Kuaidi100Result {
  state: string
  tracks: Kuaidi100Track[]
}

const responseSchema = z.object({
  status: z.union([z.string(), z.number()]).optional(),
  returnCode: z.union([z.string(), z.number()]).optional(),
  message: z.string().optional(),
  state: z.union([z.string(), z.number()]).optional(),
  data: z.array(z.object({
    time: z.string().optional(),
    ftime: z.string().optional(),
    context: z.string().optional(),
    status: z.string().optional(),
    statusCode: z.union([z.string(), z.number()]).optional(),
    location: z.string().optional(),
  }).passthrough()).optional(),
}).passthrough()

function truncate(value: string, maxLength: number): string {
  return Array.from(value).slice(0, maxLength).join('')
}

function safeProviderMessage(message: string | undefined): string {
  const normalized = (message ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim()
  return truncate(normalized || '未知错误', 200)
}

/** 按官方协议生成表单：sign = MD5(param + key + customer) 的 32 位大写值 */
export function buildKuaidi100Request(input: Kuaidi100QueryInput, credentials: Kuaidi100Credentials) {
  const carrier = SHIPPING_CARRIERS.find(item => item.code === input.carrierCode)
  if (!carrier) throw new Kuaidi100Error('当前快递公司不支持快递100轨迹查询')
  if (input.trackingNo.length < 6 || input.trackingNo.length > 32) {
    throw new Kuaidi100Error('运单号长度不符合快递100查询要求（6~32 位）')
  }
  const phone = input.phone.trim()
  if ((carrier.code === 'sf' || carrier.code === 'zto') && !phone) {
    throw new Kuaidi100Error('顺丰或中通轨迹查询需要收件人联系电话')
  }
  const param = JSON.stringify({
    com: carrier.kuaidi100_code,
    num: input.trackingNo,
    ...(phone ? { phone } : {}),
    ...(input.destination.trim() ? { to: input.destination.trim() } : {}),
    resultv2: '4',
    show: '0',
    order: 'desc',
    lang: 'zh',
  })
  const sign = createHash('md5').update(param + credentials.key + credentials.customer).digest('hex').toUpperCase()
  return {
    url: KUAIDI100_ENDPOINT,
    body: new URLSearchParams({ customer: credentials.customer, sign, param }),
    param,
  }
}

/** 校验并规范化第三方响应；业务错误只返回经过清理的公开原因 */
export function parseKuaidi100Response(payload: unknown): Kuaidi100Result {
  const parsed = responseSchema.safeParse(payload)
  if (!parsed.success) throw new Kuaidi100Error('快递100返回了无法识别的数据')
  const body = parsed.data
  const code = String(body.status ?? body.returnCode ?? '')
  if (code !== '200') {
    throw new Kuaidi100Error(`快递100查询失败：${safeProviderMessage(body.message)}`)
  }
  if (!body.data) throw new Kuaidi100Error('快递100响应缺少轨迹数据')
  return {
    state: String(body.state ?? ''),
    tracks: body.data.slice(0, MAX_TRACK_EVENTS).map((track) => ({
      time: truncate(track.time ?? '', 50),
      ftime: truncate(track.ftime ?? track.time ?? '', 50),
      context: truncate(track.context ?? '', 4000),
      status: truncate(track.status ?? '', 100),
      status_code: truncate(String(track.statusCode ?? ''), 20),
      location: truncate(track.location ?? '', 500),
    })),
  }
}

export function hasKuaidi100Credentials(): boolean {
  return Boolean(KUAIDI100_CUSTOMER && KUAIDI100_KEY)
}

/** 调用官方实时查询接口；不记录请求表单、签名、密钥、手机号或运单号 */
export async function queryKuaidi100(input: Kuaidi100QueryInput): Promise<Kuaidi100Result> {
  if (!hasKuaidi100Credentials()) throw new Kuaidi100Error('快递100环境变量凭证尚未配置')
  const request = buildKuaidi100Request(input, { customer: KUAIDI100_CUSTOMER, key: KUAIDI100_KEY })
  let response: Response
  try {
    response = await fetch(request.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: request.body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  }
  catch {
    throw new Kuaidi100Error('快递100服务连接失败或请求超时')
  }
  if (!response.ok) throw new Kuaidi100Error(`快递100服务返回 HTTP ${response.status}`)
  let payload: unknown
  try {
    payload = await response.json()
  }
  catch {
    throw new Kuaidi100Error('快递100返回了非 JSON 响应')
  }
  return parseKuaidi100Response(payload)
}
