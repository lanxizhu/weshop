import { Router } from 'express'
import type { Address } from '@weshop/shared'
import { MAX_ADDRESSES_PER_USER } from '@weshop/shared'
import { requireAuth } from '../auth.js'
import { databaseNow, entityId, getDb, toApi } from '../db.js'
import { setOperationError } from '../operation-context.js'
import { BusinessError } from '../operation-error.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { validateAddress } from '../validate.js'

export const addressesRouter = Router()

// 地址全部接口都需要登录，uid 取自令牌而非请求参数
addressesRouter.use(requireAuth)

async function listAddresses(uid: number): Promise<Address[]> {
  const rows = await getDb().address.findMany({
    where: { user_id: entityId(uid) },
    orderBy: [{ is_default: 'desc' }, { id: 'desc' }],
  })
  return toApi(rows) as Address[]
}

async function getOwnedAddress(uid: number, id: number | string): Promise<Address | undefined> {
  const address = await getDb().address.findFirst({
    where: { id: entityId(id), user_id: entityId(uid) },
  })
  return address ? toApi(address) as Address : undefined
}

/** 地址列表（默认地址在前，其余按创建倒序） */
addressesRouter.get('/', async (_req, res) => {
  res.json({ addresses: await listAddresses(res.locals.uid as number) })
})

/** 新建地址：首条自动设为默认；显式设默认时清掉旧默认 */
addressesRouter.post('/', auditRoute('address', 'create'), async (req, res) => {
  const uid = res.locals.uid as number
  const result = validateAddress(req.body)
  if (result.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: result.errors })
  }

  const input = result.value
  const address = await inOperationTransaction(async () => {
    const count = await getDb().address.count({ where: { user_id: entityId(uid) } })
    if (count >= MAX_ADDRESSES_PER_USER) {
      throw new BusinessError(400, 'conflict', `地址最多保存 ${MAX_ADDRESSES_PER_USER} 条`)
    }
    const isDefault = input.is_default || count === 0
    if (isDefault) {
      await getDb().address.updateMany({ where: { user_id: entityId(uid) }, data: { is_default: 0 } })
    }
    const created = await getDb().address.create({
      data: {
        user_id: entityId(uid),
        receiver: input.receiver,
        phone: input.phone,
        province: input.province,
        city: input.city,
        district: input.district,
        detail: input.detail,
        is_default: isDefault ? 1 : 0,
      },
    })
    await recordOperation({
      result: 'success',
      target: { type: 'address', id: created.id },
      changes: [{ field: 'is_default', before: false, after: isDefault }],
      metadata: { changed_fields: Object.keys(input), user_id: uid },
    })
    return toApi(created) as Address
  })
  res.status(201).json({ address })
})

/** 更新地址（全量字段）；日志只记录默认标记及变更字段名，不复制隐私内容 */
addressesRouter.put('/:id', auditRoute('address', 'update', { type: 'address', idParam: 'id' }), async (req, res) => {
  const uid = res.locals.uid as number
  const result = validateAddress(req.body)
  if (result.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: result.errors })
  }

  const input = result.value
  const address = await inOperationTransaction(async () => {
    const existing = await getOwnedAddress(uid, req.params.id)
    if (!existing) throw new BusinessError(404, 'not_found', '地址不存在')
    if (input.is_default) {
      await getDb().address.updateMany({
        where: { user_id: entityId(uid), id: { not: entityId(existing.id) } },
        data: { is_default: 0 },
      })
    }
    const updated = await getDb().address.update({
      where: { id: entityId(existing.id) },
      data: {
        receiver: input.receiver,
        phone: input.phone,
        province: input.province,
        city: input.city,
        district: input.district,
        detail: input.detail,
        is_default: input.is_default ? 1 : 0,
        updated_at: databaseNow(),
      },
    })
    await recordOperation({
      result: 'success',
      target: { type: 'address', id: existing.id },
      changes: [{ field: 'is_default', before: existing.is_default === 1, after: input.is_default === true }],
      metadata: { changed_fields: Object.keys(input), user_id: uid },
    })
    return toApi(updated) as Address
  })
  res.json({ address })
})

/** 设为默认地址 */
addressesRouter.patch('/:id/default', auditRoute('address', 'set_default', { type: 'address', idParam: 'id' }), async (req, res) => {
  const uid = res.locals.uid as number
  const address = await inOperationTransaction(async () => {
    const existing = await getOwnedAddress(uid, req.params.id)
    if (!existing) throw new BusinessError(404, 'not_found', '地址不存在')
    await getDb().address.updateMany({ where: { user_id: entityId(uid) }, data: { is_default: 0 } })
    const updated = await getDb().address.update({
      where: { id: entityId(existing.id) },
      data: { is_default: 1, updated_at: databaseNow() },
    })
    await recordOperation({
      result: 'success',
      target: { type: 'address', id: existing.id },
      changes: [{ field: 'is_default', before: existing.is_default === 1, after: true }],
      metadata: { user_id: uid },
    })
    return toApi(updated) as Address
  })
  res.json({ address })
})

/** 删除地址：删的是默认地址且仍有剩余时，把最新一条提为默认 */
addressesRouter.delete('/:id', auditRoute('address', 'delete', { type: 'address', idParam: 'id' }), async (req, res) => {
  const uid = res.locals.uid as number
  await inOperationTransaction(async () => {
    const existing = await getOwnedAddress(uid, req.params.id)
    if (!existing) throw new BusinessError(404, 'not_found', '地址不存在')
    await getDb().address.delete({ where: { id: entityId(existing.id) } })
    if (existing.is_default === 1) {
      const latest = await getDb().address.findFirst({
        where: { user_id: entityId(uid) },
        orderBy: { id: 'desc' },
      })
      if (latest) {
        await getDb().address.update({ where: { id: latest.id }, data: { is_default: 1 } })
      }
    }
    await recordOperation({
      result: 'success',
      target: { type: 'address', id: existing.id },
      changes: [{ field: 'is_default', before: existing.is_default === 1, after: null }],
      metadata: { user_id: uid },
    })
  })
  res.json({ ok: true })
})
