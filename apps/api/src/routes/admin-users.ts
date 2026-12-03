import { Router } from 'express'
import type { OperationChange } from '@weshop/shared'
import { requireSuperAdmin, signAdminToken } from '../auth.js'
import {
  createAdmin,
  deleteAdmin,
  getAdminById,
  listAdmins,
  updateAdminPassword,
  updateAdminProfile,
  updateAdminStatus,
} from '../db.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { hashPassword } from '../password.js'
import { isUniqueConstraintError } from '../utils/prisma-error.js'
import { validateAdminCreate, validateAdminPassword, validateAdminProfile, validateAdminStatus } from '../validate.js'

// app.ts 保留 requireAdmin；主管理员权限在各路由单独声明，确保拒绝也进入审计
export const adminUsersRouter = Router()

/** 后台账号列表：只返回公开资料，绝不包含密码散列或令牌版本 */
adminUsersRouter.get('/', requireSuperAdmin, async (_req, res) => {
  const admins = await listAdmins()
  res.json({ admins, total: admins.length })
})

/** 新增普通后台账号；主管理员只能由首次初始化创建 */
adminUsersRouter.post('/', auditRoute('admin', 'create', { type: 'admin' }), requireSuperAdmin, async (req, res) => {
  const parsed = validateAdminCreate(req.body)
  if (parsed.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: parsed.errors })
  }

  const passwordHash = await hashPassword(parsed.value.password)
  try {
    const admin = await inOperationTransaction(async () => {
      const created = await createAdmin(parsed.value.username, passwordHash)
      await recordOperation({
        result: 'success',
        target: { type: 'admin', id: created.id, name: created.nick_name || created.username },
        changes: [
          { field: 'username', before: null, after: created.username },
          { field: 'nick_name', before: null, after: created.nick_name },
        ],
      })
      return created
    })
    res.status(201).json({ admin })
  }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      setOperationError('conflict')
      return res.status(409).json({ errors: ['用户名已存在'] })
    }
    throw error
  }
})

/** 修改登录名称、昵称与头像；主账号登录名固定，避免误改后失去账号识别 */
adminUsersRouter.put(
  '/:id/profile',
  auditRoute('admin', 'update_profile', { type: 'admin', idParam: 'id' }),
  requireSuperAdmin,
  async (req, res) => {
    const parsed = validateAdminProfile(req.body)
    if (parsed.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: parsed.errors })
    }

    try {
      const result = await inOperationTransaction(async () => {
        const target = await getAdminById(req.params.id)
        if (!target) return { error: 'not_found' } as const
        if (target.is_super_admin && parsed.value.username !== target.username) {
          return { error: 'invalid_state' } as const
        }

        const admin = await updateAdminProfile(target.id, parsed.value)
        const changes: OperationChange[] = []
        if (target.username !== admin.username) {
          changes.push({ field: 'username', before: target.username, after: admin.username })
        }
        if (target.nick_name !== admin.nick_name) {
          changes.push({ field: 'nick_name', before: target.nick_name, after: admin.nick_name })
        }
        if (target.avatar_url !== admin.avatar_url) {
          changes.push({ field: 'avatar_changed', before: false, after: true })
        }
        await recordOperation({
          result: 'success',
          target: { type: 'admin', id: admin.id, name: admin.nick_name || admin.username },
          changes,
          metadata: { noop: changes.length === 0 },
        })
        return { error: null, admin } as const
      })

      if (result.error) {
        setOperationError(result.error)
        if (result.error === 'not_found') return res.status(404).json({ errors: ['后台用户不存在'] })
        return res.status(400).json({ errors: ['主管理员登录名不可修改'] })
      }
      res.json({ admin: result.admin })
    }
    catch (error) {
      if (isUniqueConstraintError(error)) {
        setOperationError('conflict')
        return res.status(409).json({ errors: ['用户名已存在'] })
      }
      throw error
    }
  },
)

/** 重置密码并吊销目标账号全部旧令牌；重置当前主账号时返回新令牌保持本会话 */
adminUsersRouter.put(
  '/:id/password',
  auditRoute('admin', 'reset_password', { type: 'admin', idParam: 'id' }),
  requireSuperAdmin,
  async (req, res) => {
    const parsed = validateAdminPassword(req.body)
    if (parsed.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: parsed.errors })
    }

    const passwordHash = await hashPassword(parsed.value.password)
    const result = await inOperationTransaction(async () => {
      const target = await getAdminById(req.params.id)
      if (!target) return { error: 'not_found' } as const

      await updateAdminPassword(target.id, passwordHash)
      const admin = (await getAdminById(target.id))!
      await recordOperation({
        result: 'success',
        target: { type: 'admin', id: admin.id, name: admin.nick_name || admin.username },
        metadata: { changed_fields: ['password'] },
      })
      return { error: null, admin } as const
    })
    if (result.error) {
      setOperationError('not_found')
      return res.status(404).json({ errors: ['后台用户不存在'] })
    }

    const token = result.admin.id === res.locals.adminId ? await signAdminToken(result.admin.id) : undefined
    res.json({ admin: result.admin, ...(token ? { token } : {}) })
  },
)

/** 禁用 / 恢复普通后台账号；主管理员不可禁用 */
adminUsersRouter.patch(
  '/:id/status',
  auditRoute('admin', 'change_status', { type: 'admin', idParam: 'id' }),
  requireSuperAdmin,
  async (req, res) => {
    const parsed = validateAdminStatus(req.body)
    if (parsed.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: parsed.errors })
    }

    const result = await inOperationTransaction(async () => {
      const target = await getAdminById(req.params.id)
      if (!target) return { error: 'not_found' } as const
      if (target.is_super_admin && parsed.value.status === 'disabled') {
        return { error: 'invalid_state' } as const
      }

      await updateAdminStatus(target.id, parsed.value.status)
      const admin = (await getAdminById(target.id))!
      await recordOperation({
        result: 'success',
        target: { type: 'admin', id: admin.id, name: admin.nick_name || admin.username },
        changes: [{ field: 'status', before: target.status, after: admin.status }],
        metadata: { noop: target.status === admin.status },
      })
      return { error: null, admin } as const
    })
    if (result.error) {
      setOperationError(result.error)
      if (result.error === 'not_found') return res.status(404).json({ errors: ['后台用户不存在'] })
      return res.status(400).json({ errors: ['主管理员不可禁用'] })
    }
    res.json({ admin: result.admin })
  },
)

/** 删除普通后台账号；主管理员不可删除 */
adminUsersRouter.delete(
  '/:id',
  auditRoute('admin', 'delete', { type: 'admin', idParam: 'id' }),
  requireSuperAdmin,
  async (req, res) => {
    const result = await inOperationTransaction(async () => {
      const target = await getAdminById(req.params.id)
      if (!target) return { error: 'not_found' } as const
      if (target.is_super_admin) return { error: 'invalid_state' } as const

      await deleteAdmin(target.id)
      await recordOperation({
        result: 'success',
        target: { type: 'admin', id: target.id, name: target.nick_name || target.username },
      })
      return { error: null } as const
    })
    if (result.error) {
      setOperationError(result.error)
      if (result.error === 'not_found') return res.status(404).json({ errors: ['后台用户不存在'] })
      return res.status(400).json({ errors: ['主管理员不可删除'] })
    }
    res.json({ deleted: true })
  },
)
