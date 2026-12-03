import { Router } from 'express'
import type { LoginResult } from '@weshop/shared'
import { requireAuth, signToken } from '../auth.js'
import { WX_APPID, WX_SECRET } from '../config.js'
import { databaseNow, entityId, getDb, getUserById, upsertUserByOpenid } from '../db.js'
import { logger } from '../logger.js'
import { setOperationActor, setOperationError } from '../operation-context.js'
import { BusinessError } from '../operation-error.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { validateProfile } from '../validate.js'

export const authRouter = Router()

let mockWarned = false

type OpenidResult = { openid: string } | {
  errors: string[]
  errorCode: 'invalid_credentials' | 'upstream_error'
}

/** 用 wx.login 的 code 换 openid：配置了微信凭证走 code2session，否则走开发 Mock（openid = dev_<code>） */
async function resolveOpenid(code: string): Promise<OpenidResult> {
  if (!WX_APPID || !WX_SECRET) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(code)) {
      return { errors: ['Mock 登录 code 仅支持 1~64 位字母、数字、下划线和连字符'], errorCode: 'invalid_credentials' }
    }
    if (!mockWarned) {
      mockWarned = true
      logger.warn('未配置 WX_APPID/WX_SECRET，微信登录处于 Mock 模式（openid = dev_<code>），请勿用于生产')
    }
    return { openid: `dev_${code}` }
  }
  try {
    const url =
      `https://api.weixin.qq.com/sns/jscode2session?appid=${WX_APPID}` +
      `&secret=${WX_SECRET}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    const data = (await res.json()) as { openid?: string; errcode?: number; errmsg?: string }
    if (!data.openid) {
      logger.warn('code2session 失败', { errcode: data.errcode, errmsg: data.errmsg })
      return { errors: [`微信登录失败${data.errmsg ? `：${data.errmsg}` : ''}`], errorCode: 'invalid_credentials' }
    }
    return { openid: data.openid }
  } catch {
    return { errors: ['微信登录服务暂时不可用，请稍后重试'], errorCode: 'upstream_error' }
  }
}

/** 小程序登录：code → openid → upsert 用户 → 事务内审计 → 签发令牌 */
authRouter.post('/login', auditRoute('auth', 'user_login'), async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const code = String(body.code ?? '').trim()
  if (!code) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['code 不能为空'] })
  }

  let profile: { nick_name?: string, avatar_url?: string } = {}
  if (body.nickName !== undefined || body.avatarUrl !== undefined) {
    const profileResult = validateProfile({ nick_name: body.nickName, avatar_url: body.avatarUrl })
    if (profileResult.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: profileResult.errors })
    }
    profile = profileResult.value
  }

  const result = await resolveOpenid(code)
  if ('errors' in result) {
    // 匿名失败仅由现有响应兜底聚合计数，不逐条写 MySQL。
    setOperationError(result.errorCode)
    return res.status(400).json({ errors: result.errors })
  }

  const user = await inOperationTransaction(async () => {
    const user = await upsertUserByOpenid(result.openid, profile)
    // 登录没有鉴权中间件，只能使用数据库用户 ID 和昵称建立可信操作者。
    setOperationActor({ type: 'user', id: user.id, name: user.nick_name })
    if (user.status === 'disabled') {
      throw new BusinessError(403, 'account_disabled', '账号已被禁用，请联系客服')
    }
    await recordOperation({
      result: 'success',
      target: { type: 'user', id: user.id, name: user.nick_name },
    })
    return user
  })
  const payload: LoginResult = { token: signToken(user.id), user }
  res.json(payload)
})

/** 当前登录用户 */
authRouter.get('/me', requireAuth, async (req, res) => {
  res.json({ user: await getUserById(res.locals.uid as number) })
})

/** 更新当前用户资料（昵称 / 头像） */
authRouter.put('/me', requireAuth, auditRoute('user', 'update_profile'), async (req, res) => {
  const result = validateProfile(req.body)
  if (result.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: result.errors })
  }
  const uid = res.locals.uid as number
  const user = await inOperationTransaction(async () => {
    const existing = await getUserById(uid)
    if (!existing) throw new BusinessError(404, 'not_found', '用户不存在')
    await getDb().user.update({
      where: { id: entityId(uid) },
      data: {
        ...(result.value.nick_name !== undefined ? { nick_name: result.value.nick_name } : {}),
        ...(result.value.avatar_url !== undefined ? { avatar_url: result.value.avatar_url } : {}),
        updated_at: databaseNow(),
      },
    })
    await recordOperation({
      result: 'success',
      target: { type: 'user', id: uid, name: result.value.nick_name ?? existing.nick_name },
      changes: [
        ...(result.value.nick_name !== undefined
          ? [{ field: 'nick_name', before: existing.nick_name, after: result.value.nick_name }]
          : []),
        ...(result.value.avatar_url !== undefined
          ? [{ field: 'avatar_changed', before: false, after: result.value.avatar_url !== existing.avatar_url }]
          : []),
      ],
      metadata: {
        changed_fields: Object.keys(result.value),
        user_id: uid,
      },
    })
    return getUserById(uid)
  })
  res.json({ user })
})
