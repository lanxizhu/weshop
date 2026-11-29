import { Router } from 'express'
import type { Category } from '@weshop/shared'
import { requireAdmin } from '../auth.js'
import { databaseNow, entityId, getDb, inTransaction, toApi } from '../db.js'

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
categoriesRouter.post('/', async (req, res) => {
  const name = String((req.body as { name?: unknown }).name ?? '').trim()
  if (!name) return res.status(400).json({ errors: ['分类名称不能为空'] })
  if (name.length > 20) return res.status(400).json({ errors: ['分类名称不能超过 20 字'] })
  if (await getDb().category.findUnique({ where: { name }, select: { id: true } })) {
    return res.status(400).json({ errors: ['分类已存在'] })
  }
  const category = await inTransaction(async () => {
    const aggregate = await getDb().category.aggregate({ _max: { sort_order: true } })
    return getDb().category.create({
      data: { name, sort_order: (aggregate._max.sort_order ?? 0) + 1 },
    })
  })
  res.status(201).json({ category: { ...toApi(category), product_count: 0 } })
})

/** 调整展示顺序：ids 按期望顺序传入全部现有分类 id（须注册在 /:id 之前） */
categoriesRouter.put('/reorder', async (req, res) => {
  const { ids } = req.body as { ids?: unknown }
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isInteger(Number(id)))) {
    return res.status(400).json({ errors: ['ids 必须是非空整数数组'] })
  }
  const rows = await getDb().category.findMany({ select: { id: true } })
  const existing = rows.map((row) => Number(row.id))
  if (ids.length !== existing.length || !existing.every((id) => ids.map(Number).includes(id))) {
    return res.status(400).json({ errors: ['ids 与现有分类不匹配'] })
  }
  await inTransaction(async () => {
    for (const [index, id] of ids.entries()) {
      await getDb().category.update({ where: { id: entityId(Number(id)) }, data: { sort_order: index } })
    }
  })
  res.json({ categories: await listCategories() })
})

/** 重命名分类（同步更新该分类下所有商品） */
categoriesRouter.put('/:id', async (req, res) => {
  const name = String((req.body as { name?: unknown }).name ?? '').trim()
  if (!name) return res.status(400).json({ errors: ['分类名称不能为空'] })
  if (name.length > 20) return res.status(400).json({ errors: ['分类名称不能超过 20 字'] })
  const existing = await getDb().category.findUnique({ where: { id: entityId(req.params.id) } })
  if (!existing) return res.status(404).json({ errors: ['分类不存在'] })
  if (await getDb().category.findFirst({
    where: { name, id: { not: entityId(req.params.id) } },
    select: { id: true },
  })) {
    return res.status(400).json({ errors: ['分类已存在'] })
  }
  await inTransaction(async () => {
    await getDb().category.update({ where: { id: existing.id }, data: { name } })
    await getDb().product.updateMany({
      where: { category: existing.name },
      data: { category: name, updated_at: databaseNow() },
    })
  })
  const category = toApi(await getDb().category.findUnique({ where: { id: existing.id } }))!
  res.json({ category: await withProductCount(category) })
})

/** 删除分类：无商品直接删；有商品需带 ?migrateTo=<目标分类名> 迁移后删除 */
categoriesRouter.delete('/:id', async (req, res) => {
  const category = await getDb().category.findUnique({ where: { id: entityId(req.params.id) } })
  if (!category) return res.status(404).json({ errors: ['分类不存在'] })
  const used = await getDb().product.count({ where: { category: category.name } })

  if (used === 0) {
    await getDb().category.delete({ where: { id: category.id } })
    return res.json({ ok: true, migrated: 0 })
  }

  const migrateTo = String((req.query as { migrateTo?: unknown }).migrateTo ?? '').trim()
  if (!migrateTo) return res.status(400).json({ errors: [`该分类下还有 ${used} 个商品，请迁移后删除`] })
  if (migrateTo === category.name) return res.status(400).json({ errors: ['目标分类不能与待删除分类相同'] })
  if (!await getDb().category.findUnique({ where: { name: migrateTo }, select: { id: true } })) {
    return res.status(400).json({ errors: ['目标分类不存在'] })
  }
  const migrated = await inTransaction(async () => {
    const result = await getDb().product.updateMany({
      where: { category: category.name },
      data: { category: migrateTo, updated_at: databaseNow() },
    })
    await getDb().category.delete({ where: { id: category.id } })
    return result.count
  })
  res.json({ ok: true, migrated })
})
