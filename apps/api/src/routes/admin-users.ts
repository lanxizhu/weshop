import { Router } from 'express'
import { signAdminToken } from '../auth.js'
import {
  createAdmin,
  deleteAdmin,
  getAdminById,
  listAdmins,
  updateAdminPassword,
  updateAdminProfile,
  updateAdminStatus,
} from '../db.js'
import { hashPassword } from '../password.js'
import { isUniqueConstraintError } from '../utils/prisma-error.js'
import { validateAdminCreate, validateAdminPassword, validateAdminProfile, validateAdminStatus } from '../validate.js'

// 鉴权由 app.ts 挂载点的 requireAdmin + requireSuperAdmin 统一处理
export const adminUsersRouter = Router()

/** 后台账号列表：只返回公开资料，绝不包含密码散列或令牌版本 */
adminUsersRouter.get('/', async (_req, res) => {
  const admins = await listAdmins()
  res.json({ admins, total: admins.length })
})

/** 新增普通后台账号；主管理员只能由首次初始化创建 */
adminUsersRouter.post('/', async (req, res) => {
  const parsed = validateAdminCreate(req.body)
  if (parsed.errors) return res.status(400).json({ errors: parsed.errors })

  try {
    const admin = await createAdmin(parsed.value.username, await hashPassword(parsed.value.password))
    res.status(201).json({ admin })
  }
  catch (error) {
    if (isUniqueConstraintError(error)) return res.status(409).json({ errors: ['用户名已存在'] })
    throw error
  }
})

/** 修改登录名称、昵称与头像；主账号登录名固定，避免误改后失去账号识别 */
adminUsersRouter.put('/:id/profile', async (req, res) => {
  const parsed = validateAdminProfile(req.body)
  if (parsed.errors) return res.status(400).json({ errors: parsed.errors })

  const target = await getAdminById(req.params.id)
  if (!target) return res.status(404).json({ errors: ['后台用户不存在'] })
  if (target.is_super_admin && parsed.value.username !== target.username) {
    return res.status(400).json({ errors: ['主管理员登录名不可修改'] })
  }

  try {
    const admin = await updateAdminProfile(target.id, parsed.value)
    res.json({ admin })
  }
  catch (error) {
    if (isUniqueConstraintError(error)) return res.status(409).json({ errors: ['用户名已存在'] })
    throw error
  }
})

/** 重置密码并吊销目标账号全部旧令牌；重置当前主账号时返回新令牌保持本会话 */
adminUsersRouter.put('/:id/password', async (req, res) => {
  const parsed = validateAdminPassword(req.body)
  if (parsed.errors) return res.status(400).json({ errors: parsed.errors })

  const target = await getAdminById(req.params.id)
  if (!target) return res.status(404).json({ errors: ['后台用户不存在'] })

  await updateAdminPassword(target.id, await hashPassword(parsed.value.password))
  const token = target.id === res.locals.adminId ? await signAdminToken(target.id) : undefined
  res.json({ admin: await getAdminById(target.id), ...(token ? { token } : {}) })
})

/** 禁用 / 恢复普通后台账号；主管理员不可禁用 */
adminUsersRouter.patch('/:id/status', async (req, res) => {
  const parsed = validateAdminStatus(req.body)
  if (parsed.errors) return res.status(400).json({ errors: parsed.errors })

  const target = await getAdminById(req.params.id)
  if (!target) return res.status(404).json({ errors: ['后台用户不存在'] })
  if (target.is_super_admin && parsed.value.status === 'disabled') {
    return res.status(400).json({ errors: ['主管理员不可禁用'] })
  }

  await updateAdminStatus(target.id, parsed.value.status)
  res.json({ admin: await getAdminById(target.id) })
})

/** 删除普通后台账号；主管理员不可删除 */
adminUsersRouter.delete('/:id', async (req, res) => {
  const target = await getAdminById(req.params.id)
  if (!target) return res.status(404).json({ errors: ['后台用户不存在'] })
  if (target.is_super_admin) return res.status(400).json({ errors: ['主管理员不可删除'] })

  await deleteAdmin(target.id)
  res.json({ deleted: true })
})
