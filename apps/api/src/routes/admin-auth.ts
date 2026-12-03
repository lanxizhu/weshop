import { Router } from 'express'
import type { AdminLoginResult } from '@weshop/shared'
import { requireAdmin, signAdminToken } from '../auth.js'
import { getAdminAuthById, getAdminAuthByUsername, getAdminById, updateAdminPassword } from '../db.js'
import { setOperationActor, setOperationError } from '../operation-context.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { hashPassword, verifyPassword } from '../password.js'
import { validatePasswordStrength } from '../validate.js'

export const adminAuthRouter = Router()

/** 管理员登录：username + password → 管理员令牌 */
adminAuthRouter.post('/login', auditRoute('auth', 'admin_login', { type: 'admin' }), async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const username = String(body.username ?? '').trim()
  const password = String(body.password ?? '')
  if (!username || !password) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['用户名和密码不能为空'] })
  }

  const admin = await getAdminAuthByUsername(username)
  // 用户不存在与密码错误统一提示，避免泄露账号是否存在
  if (!admin || !(await verifyPassword(password, admin.password_hash))) {
    setOperationError('invalid_credentials')
    return res.status(401).json({ errors: ['用户名或密码错误'] })
  }

  // 只有凭证通过后才建立可信身份；匿名失败由响应兜底聚合，不逐条写入 MySQL
  setOperationActor({ type: 'admin', id: admin.id, name: admin.nick_name || admin.username })
  if (admin.status === 'disabled') {
    setOperationError('account_disabled')
    return res.status(403).json({ errors: ['账号已被禁用，请联系主管理员'] })
  }

  const payload: AdminLoginResult = {
    token: await signAdminToken(admin.id),
    admin: (await getAdminById(admin.id))!,
  }
  await recordOperation({
    result: 'success',
    target: { type: 'admin', id: admin.id, name: admin.nick_name || admin.username },
  })
  res.json(payload)
})

/** 当前登录管理员 */
adminAuthRouter.get('/me', requireAdmin, async (req, res) => {
  res.json({ admin: await getAdminById(res.locals.adminId as number) })
})

/**
 * 修改密码（需管理员令牌）：校验旧密码与新密码强度后更新哈希，
 * 同时递增 token_version 使该管理员既有令牌全部失效，响应中返回新令牌供当前会话继续使用
 */
adminAuthRouter.put(
  '/password',
  requireAdmin,
  auditRoute('auth', 'change_password', { type: 'admin' }),
  async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const oldPassword = String(body.oldPassword ?? '')
    const newPassword = String(body.newPassword ?? '')
    if (!oldPassword || !newPassword) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: ['旧密码和新密码不能为空'] })
    }

    const pwErrors = validatePasswordStrength(newPassword)
    if (pwErrors.length) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: pwErrors })
    }

    const passwordHash = await hashPassword(newPassword)
    const result = await inOperationTransaction(async () => {
      const admin = await getAdminAuthById(res.locals.adminId as number)
      if (!admin) return { error: 'not_found' } as const
      if (!(await verifyPassword(oldPassword, admin.password_hash))) {
        return { error: 'invalid_credentials' } as const
      }

      await updateAdminPassword(admin.id, passwordHash)
      await recordOperation({
        result: 'success',
        target: { type: 'admin', id: admin.id, name: admin.nick_name || admin.username },
        metadata: { changed_fields: ['password'] },
      })
      return { error: null, admin } as const
    })

    if (result.error) {
      setOperationError(result.error)
      if (result.error === 'not_found') return res.status(404).json({ errors: ['后台用户不存在'] })
      return res.status(400).json({ errors: ['旧密码不正确'] })
    }
    res.json({
      token: await signAdminToken(result.admin.id),
      message: '密码修改成功，其他设备的登录态已全部失效',
    })
  },
)
