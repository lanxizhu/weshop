import { Router } from 'express'
import type { Category } from '@weshop/shared'
import { requireAdmin } from '../auth.js'
import { databaseNow, entityId, getDb, toApi } from '../db.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { validateBatchIds } from '../validate.js'

export const categoriesRouter = Router()

// 管理端写操作需要管理员鉴权；GET 列表对小程序公开
categoriesRouter.use((req, res, next) => {
  if (req.method === 'GET') return next()
  return requireAdmin(req, res, next)
})

async function withProductCount(category: { id: number, name: string, sort_order: number, created_at: string }): Promise<Category> {
  const product_count = await getDb().product.count({ where: { category: category.name } })
  return { ...category, product_count }
}

async function listCategories(): Promise<Category[]> {
  const [categories, counts] = await Promise.all([
    getDb().category.findMany({ orderBy: [{ sort_order: 'asc' }, { id: 'asc' }] }),
    getDb().product.groupBy({ by: ['category'], _count: { _all: true } }),
  ])
  const countByName = new Map(counts.map((row) => [row.category, row._count._all]))
  return categories.map((category) => ({
    ...toApi(category),
    product_count: countByName.get(category.name) ?? 0,
  }))
}

/** 分类列表（按 sort_order 排序，附带每个分类下的商品数量） */
categoriesRouter.get('/', async (_req, res) => {
  res.json({ categories: await listCategories() })
})

/** 新建分类（排在最后） */
categoriesRouter.post('/', auditRoute('category', 'create', { type: 'category' }), async (req, res) => {
  const name = String((req.body as { name?: unknown }).name ?? '').trim()
  if (!name) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['分类名称不能为空'] })
  }
  if (name.length > 20) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['分类名称不能超过 20 字'] })
  }
  if (await getDb().category.findUnique({ where: { name }, select: { id: true } })) {
    setOperationError('conflict')
    return res.status(400).json({ errors: ['分类已存在'] })
  }
  const category = await inOperationTransaction(async () => {
    const aggregate = await getDb().category.aggregate({ _max: { sort_order: true } })
    const created = await getDb().category.create({
      data: { name, sort_order: (aggregate._max.sort_order ?? 0) + 1 },
    })
    await recordOperation({
      result: 'success',
      target: { type: 'category', id: created.id, name: created.name },
      changes: [
        { field: 'name', before: null, after: created.name },
        { field: 'sort_order', before: null, after: created.sort_order },
      ],
      metadata: { noop: false },
    })
    return created
  })
  res.status(201).json({ category: { ...toApi(category), product_count: 0 } })
})

/** 调整展示顺序：ids 按期望顺序传入全部现有分类 id（须注册在 /:id 之前） */
categoriesRouter.put('/reorder', auditRoute('category', 'reorder', { type: 'category' }), async (req, res) => {
  const parsed = validateBatchIds(req.body)
  if (parsed.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: parsed.errors })
  }
  const { ids } = parsed.value
  const updatedIds = await inOperationTransaction(async () => {
    const rows = await getDb().category.findMany({ select: { id: true, sort_order: true } })
    const byId = new Map(rows.map(row => [Number(row.id), row]))
    if (ids.length !== rows.length || new Set(ids).size !== ids.length || !ids.every(id => byId.has(id))) {
      return undefined
    }
    const affectedIds: number[] = []
    for (const [index, id] of ids.entries()) {
      if (byId.get(id)!.sort_order === index) continue
      await getDb().category.update({ where: { id: entityId(id) }, data: { sort_order: index } })
      affectedIds.push(id)
    }
    await recordOperation({
      result: 'success',
      metadata: {
        requested_ids: ids,
        requested_count: ids.length,
        affected_ids: affectedIds,
        affected_count: affectedIds.length,
        updated: affectedIds.length,
        noop: affectedIds.length === 0,
      },
    })
    return affectedIds
  })
  if (!updatedIds) {
    setOperationError('conflict')
    return res.status(400).json({ errors: ['ids 与现有分类不匹配'] })
  }
  res.json({ categories: await listCategories() })
})

/** 重命名分类（同步更新该分类下所有商品） */
categoriesRouter.put('/:id', auditRoute('category', 'update', { type: 'category', idParam: 'id' }), async (req, res) => {
  const name = String((req.body as { name?: unknown }).name ?? '').trim()
  if (!name) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['分类名称不能为空'] })
  }
  if (name.length > 20) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['分类名称不能超过 20 字'] })
  }
  const existing = await getDb().category.findUnique({ where: { id: entityId(req.params.id) } })
  if (!existing) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['分类不存在'] })
  }
  if (await getDb().category.findFirst({
    where: { name, id: { not: entityId(req.params.id) } },
    select: { id: true },
  })) {
    setOperationError('conflict')
    return res.status(400).json({ errors: ['分类已存在'] })
  }
  await inOperationTransaction(async () => {
    await getDb().category.update({ where: { id: existing.id }, data: { name } })
    const migrated = await getDb().product.updateMany({
      where: { category: existing.name },
      data: { category: name, updated_at: databaseNow() },
    })
    const noop = existing.name === name
    await recordOperation({
      result: 'success',
      target: { type: 'category', id: existing.id, name },
      changes: noop ? [] : [{ field: 'name', before: existing.name, after: name }],
      metadata: { migrated: migrated.count, noop },
    })
  })
  const category = toApi(await getDb().category.findUnique({ where: { id: existing.id } }))!
  res.json({ category: await withProductCount(category) })
})

/** 删除分类：无商品直接删；有商品需带 ?migrateTo=<目标分类名> 迁移后删除 */
categoriesRouter.delete('/:id', auditRoute('category', 'delete', { type: 'category', idParam: 'id' }), async (req, res) => {
  const category = await getDb().category.findUnique({ where: { id: entityId(req.params.id) } })
  if (!category) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['分类不存在'] })
  }
  const used = await getDb().product.count({ where: { category: category.name } })

  if (used === 0) {
    await inOperationTransaction(async () => {
      await getDb().category.delete({ where: { id: category.id } })
      await recordOperation({
        result: 'success',
        target: { type: 'category', id: category.id, name: category.name },
        changes: [{ field: 'name', before: category.name, after: null }],
        metadata: { migrated: 0, deleted: 1, noop: false },
      })
    })
    return res.json({ ok: true, migrated: 0 })
  }

  const migrateTo = String((req.query as { migrateTo?: unknown }).migrateTo ?? '').trim()
  if (!migrateTo) {
    setOperationError('invalid_state')
    return res.status(400).json({ errors: [`该分类下还有 ${used} 个商品，请迁移后删除`] })
  }
  if (migrateTo === category.name) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['目标分类不能与待删除分类相同'] })
  }
  if (!await getDb().category.findUnique({ where: { name: migrateTo }, select: { id: true } })) {
    setOperationError('not_found')
    return res.status(400).json({ errors: ['目标分类不存在'] })
  }
  const migrated = await inOperationTransaction(async () => {
    const result = await getDb().product.updateMany({
      where: { category: category.name },
      data: { category: migrateTo, updated_at: databaseNow() },
    })
    await getDb().category.delete({ where: { id: category.id } })
    await recordOperation({
      result: 'success',
      target: { type: 'category', id: category.id, name: category.name },
      changes: [{ field: 'name', before: category.name, after: null }],
      metadata: { migrated: result.count, deleted: 1, noop: false },
    })
    return result.count
  })
  res.json({ ok: true, migrated })
})
