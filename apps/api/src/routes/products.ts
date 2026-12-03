import { Router } from 'express'
import type { RequestHandler } from 'express'
import { LOW_STOCK_THRESHOLD } from '@weshop/shared'
import type { OperationChange, Product, ProductSortField, ProductStats, SortOrder, StockLog } from '@weshop/shared'
import { optionalAdmin, requireAdmin } from '../auth.js'
import {
  databaseNow,
  entityId,
  getDb,
  getImages,
  getImagesForProducts,
  getProduct,
  getSkus,
  getSkusForProducts,
  inTransaction,
  productExists,
  replaceImages,
  replaceSkus,
  syncProductDerivedFields,
  toApi,
  writeStockLog,
} from '../db.js'
import type { Prisma } from '../generated/prisma/client.js'
import type { EntityId } from '../database.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { setOperationError } from '../operation-context.js'
import { escapeCsvCell } from '../utils/csv.js'
import { deleteUploads } from '../utils/upload-cleanup.js'
import { validateBatchIds, validateProduct, validateStockDelta } from '../validate.js'

// 鉴权策略：GET 列表 / 详情对小程序公开但仅返回上架商品；有效管理员令牌可查看全部。
// export.csv、库存流水与全部写操作在路由上显式挂 requireAdmin。
export const productsRouter = Router()
productsRouter.use(optionalAdmin)

const SORT_COLUMNS: Record<ProductSortField, ProductSortField> = {
  price: 'price',
  stock: 'stock',
  updated_at: 'updated_at',
}

interface ListQuery {
  search?: string
  status?: string
  category?: string
  lowStock?: string
  page?: string
  pageSize?: string
  sort?: string
  order?: string
}

function buildListFilter(query: ListQuery, isAdmin = false): Prisma.ProductWhereInput {
  const AND: Prisma.ProductWhereInput[] = isAdmin ? [] : [{ status: 'on' }]
  if (query.search) {
    AND.push({
      OR: [
        { name: { contains: query.search } },
        { description: { contains: query.search } },
      ],
    })
  }
  if (isAdmin && (query.status === 'on' || query.status === 'off')) AND.push({ status: query.status })
  if (query.category) AND.push({ category: query.category })
  if (query.lowStock === '1') AND.push({ stock: { lt: LOW_STOCK_THRESHOLD } })
  return { AND }
}

/** 商品列表：搜索 / 状态 / 分类 / 低库存过滤 + 排序 + 分页（带图片与规格） */
productsRouter.get('/', async (req, res) => {
  const query = req.query as ListQuery
  const where = buildListFilter(query, typeof res.locals.adminId === 'number')
  const sort: ProductSortField = query.sort && Object.hasOwn(SORT_COLUMNS, query.sort) ? query.sort as ProductSortField : 'updated_at'
  const order: SortOrder = query.order === 'asc' ? 'asc' : 'desc'
  const page = Math.max(1, Number.parseInt(query.page ?? '', 10) || 1)
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '', 10) || 10))
  const orderBy: Prisma.ProductOrderByWithRelationInput = { [SORT_COLUMNS[sort]]: order }

  const [total, rows] = await Promise.all([
    getDb().product.count({ where }),
    getDb().product.findMany({
      where,
      orderBy: [orderBy, { id: 'desc' }],
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
  ])
  const productIds = rows.map((product) => product.id)
  const [imagesByProduct, skusByProduct] = await Promise.all([
    getImagesForProducts(productIds),
    getSkusForProducts(productIds),
  ])
  const products: Product[] = rows.map((product) => ({
    ...toApi(product),
    images: imagesByProduct.get(Number(product.id)) ?? [],
    skus: skusByProduct.get(Number(product.id)) ?? [],
  })) as Product[]
  res.json({ products, total, page, pageSize })
})

/** 概览统计（挂在 /api/stats，见 app.ts） */
export const statsHandler: RequestHandler = async (_req, res) => {
  const rows = await getDb().$queryRaw<[ProductStats]>`
    SELECT COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN status='on' THEN 1 ELSE 0 END), 0) AS onShelf,
           COALESCE(SUM(CASE WHEN status='off' THEN 1 ELSE 0 END), 0) AS offShelf,
           COALESCE(ROUND(SUM(price * stock), 2), 0) AS totalValue,
           COALESCE(SUM(CASE WHEN stock < ${LOW_STOCK_THRESHOLD} THEN 1 ELSE 0 END), 0) AS lowStock
    FROM products`
  res.json(toApi(rows[0]!))
}

/** 导出当前过滤条件下的商品为 CSV（带 BOM，Excel 打开不乱码）；须注册在 /:id 之前 */
productsRouter.get('/export.csv', requireAdmin, auditRoute('product', 'export', { type: 'product' }), async (req, res) => {
  const where = buildListFilter(req.query as ListQuery, true)
  const rows = toApi(await getDb().product.findMany({
    where,
    orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
    take: 5000,
  }))
  const escape = escapeCsvCell
  const productIds = rows.map((product) => product.id)
  const [imagesByProduct, skusByProduct] = await Promise.all([
    getImagesForProducts(productIds),
    getSkusForProducts(productIds),
  ])
  const header = 'ID,名称,分类,价格,库存,状态,描述,图片数,规格数,创建时间,更新时间'
  const lines = rows.map((product) =>
    [
      product.id,
      escape(product.name),
      escape(product.category),
      product.price,
      product.stock,
      product.status === 'on' ? '在售' : '已下架',
      escape(product.description),
      imagesByProduct.get(product.id)?.length ?? 0,
      skusByProduct.get(product.id)?.length ?? 0,
      escape(product.created_at),
      escape(product.updated_at),
    ].join(','),
  )
  const csv = `\uFEFF${header}\n${lines.join('\n')}\n`

  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', 'attachment; filename="products.csv"')
  await recordOperation({ result: 'success', metadata: { row_count: rows.length } })
  res.send(csv)
})

/** 商品详情：公开访问不暴露下架商品，避免通过已知 id 绕过列表过滤 */
productsRouter.get('/:id', async (req, res) => {
  const product = await getProduct(req.params.id)
  const isAdmin = typeof res.locals.adminId === 'number'
  if (!product || (!isAdmin && product.status !== 'on')) return res.status(404).json({ errors: ['商品不存在'] })
  res.json({ product })
})

/** 库存流水（最新在前，最多 100 条），仅管理端可见 */
productsRouter.get('/:id/stock-logs', requireAdmin, async (req, res) => {
  if (!await productExists(req.params.id)) return res.status(404).json({ errors: ['商品不存在'] })
  const logs = await getDb().stockLog.findMany({
    where: { product_id: entityId(req.params.id) },
    orderBy: { id: 'desc' },
    take: 100,
  })
  res.json({ logs: toApi(logs) as StockLog[] })
})

/** 批量上/下架 */
productsRouter.post('/batch-status', requireAdmin, auditRoute('product', 'batch_change_status', { type: 'product' }), async (req, res) => {
  const parsed = validateBatchIds(req.body)
  if (parsed.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: parsed.errors })
  }
  const { ids } = parsed.value
  const status = String((req.body as { status?: unknown }).status)
  if (!['on', 'off'].includes(status)) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['状态不合法'] })
  }
  const updated = await inOperationTransaction(async () => {
    let count = 0
    const affected = new Set<number>()
    for (const id of ids) {
      const result = await getDb().product.updateMany({
        where: { id: entityId(id) },
        data: { status, updated_at: databaseNow() },
      })
      count += result.count
      if (result.count > 0) affected.add(id)
    }
    const affectedIds = [...affected]
    await recordOperation({
      result: 'success',
      changes: [{ field: 'status', before: null, after: status }],
      metadata: {
        requested_ids: ids,
        requested_count: ids.length,
        affected_ids: affectedIds,
        affected_count: affectedIds.length,
        updated: count,
        noop: count === 0,
      },
    })
    return count
  })
  res.json({ updated })
})

/** 收集商品占用的对象存储 URL（商品图 + 规格图），供删除后清理图片 */
async function collectProductUploads(id: EntityId): Promise<string[]> {
  return [...await getImages(id), ...(await getSkus(id)).map((sku) => sku.image)].filter((url) => url.startsWith('/uploads/'))
}

/** 批量删除（product_images / product_skus 由外键级联清理，事务提交后删除无人引用的图片文件） */
productsRouter.post('/batch-delete', requireAdmin, auditRoute('product', 'batch_delete', { type: 'product' }), async (req, res) => {
  const parsed = validateBatchIds(req.body)
  if (parsed.errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: parsed.errors })
  }
  const { ids } = parsed.value
  const { deleted, imageUrls } = await inOperationTransaction(async () => {
    const imageUrls: string[] = []
    const affected = new Set<number>()
    let count = 0
    for (const id of ids) {
      imageUrls.push(...await collectProductUploads(id))
      const result = await getDb().product.deleteMany({ where: { id: entityId(id) } })
      count += result.count
      if (result.count > 0) affected.add(id)
    }
    const affectedIds = [...affected]
    await recordOperation({
      result: 'success',
      metadata: {
        requested_ids: ids,
        requested_count: ids.length,
        affected_ids: affectedIds,
        affected_count: affectedIds.length,
        deleted: count,
        noop: count === 0,
      },
    })
    return { deleted: count, imageUrls }
  })
  await deleteUploads(imageUrls)
  res.json({ deleted })
})

/** 新建商品（规格全量写入，初始库存 > 0 的规格记 init 流水） */
productsRouter.post('/', requireAdmin, auditRoute('product', 'create', { type: 'product' }), async (req, res) => {
  const { errors, value } = validateProduct(req.body)
  if (errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors })
  }
  const productId = await inOperationTransaction(async () => {
    const product = await getDb().product.create({
      data: {
        name: value.name,
        category: value.category,
        price: value.price,
        stock: value.stock,
        description: value.description,
        status: value.status,
      },
    })
    await replaceImages(product.id, value.images)
    await replaceSkus(product.id, value.skus)
    let stockChangeCount = 0
    for (const sku of await getSkus(product.id)) {
      if (sku.stock > 0) {
        stockChangeCount += 1
        await writeStockLog({
          product_id: product.id,
          sku_id: sku.id,
          sku_name: sku.name,
          delta: sku.stock,
          stock_after: sku.stock,
          reason: 'init',
          operator: `admin:${res.locals.adminId}`,
        })
      }
    }
    await syncProductDerivedFields(product.id)
    const created = await getDb().product.findUniqueOrThrow({
      where: { id: product.id },
      select: { id: true, name: true, category: true, price: true, stock: true, status: true },
    })
    await recordOperation({
      result: 'success',
      target: { type: 'product', id: created.id, name: created.name },
      changes: [
        { field: 'name', before: null, after: created.name },
        { field: 'category', before: null, after: created.category },
        { field: 'price', before: null, after: Number(created.price) },
        { field: 'stock', before: null, after: created.stock },
        { field: 'status', before: null, after: created.status },
        { field: 'images_count', before: null, after: value.images.length },
        { field: 'skus_count', before: null, after: value.skus.length },
      ],
      metadata: { product_id: Number(created.id), stock_change_count: stockChangeCount },
    })
    return product.id
  })
  res.status(201).json({ product: await getProduct(productId) })
})

/** 复制商品：名称加「副本」，初始状态为下架，图片与规格一并复制（不写库存流水） */
productsRouter.post('/:id/duplicate', requireAdmin, auditRoute('product', 'duplicate', { type: 'product', idParam: 'id' }), async (req, res) => {
  const source = await getProduct(req.params.id)
  if (!source) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['商品不存在'] })
  }
  const id = await inOperationTransaction(async () => {
    const product = await getDb().product.create({
      data: {
        name: `${source.name.slice(0, 44)} 副本`,
        category: source.category,
        price: source.price,
        stock: source.stock,
        description: source.description,
        status: 'off',
      },
    })
    await replaceImages(product.id, source.images)
    if (source.skus.length > 0) {
      await getDb().productSku.createMany({
        data: source.skus.map((sku) => ({
          product_id: product.id,
          name: sku.name,
          price: sku.price,
          stock: sku.stock,
          image: sku.image,
          sort_order: sku.sort_order,
        })),
      })
    }
    await syncProductDerivedFields(product.id)
    await recordOperation({
      result: 'success',
      target: { type: 'product', id: product.id, name: product.name },
      changes: [
        { field: 'name', before: null, after: product.name },
        { field: 'category', before: null, after: product.category },
        { field: 'status', before: null, after: product.status },
        { field: 'images_count', before: null, after: source.images.length },
        { field: 'skus_count', before: null, after: source.skus.length },
      ],
      metadata: { product_id: Number(product.id), source: String(source.id), noop: false },
    })
    return product.id
  })
  res.status(201).json({ product: await getProduct(id) })
})

/** 更新商品（图片与规格全量替换；事务提交后清理不再被引用的图片文件） */
productsRouter.put('/:id', requireAdmin, auditRoute('product', 'update', { type: 'product', idParam: 'id' }), async (req, res) => {
  const { errors, value } = validateProduct(req.body)
  if (errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors })
  }

  const productId = entityId(req.params.id)
  const outcome = await inOperationTransaction(async () => {
    const existing = await getProduct(productId)
    if (!existing) return { error: 'not_found' as const }
    const existingSkus = existing.skus
    const ownedSkuIds = new Set(existingSkus.map((sku) => sku.id))
    if (value.skus.some((sku) => sku.id !== undefined && !ownedSkuIds.has(Number(sku.id)))) {
      return { error: 'sku_conflict' as const }
    }

    const keepIds = new Set(value.skus.filter((sku) => sku.id !== undefined).map((sku) => Number(sku.id)))
    const removedSkus = existingSkus.filter((sku) => !keepIds.has(sku.id))
    if (removedSkus.length > 0) {
      const activeOrder = await getDb().orderItem.findFirst({
        where: {
          sku_id: { in: removedSkus.map((sku) => entityId(sku.id)) },
          order: { status: { in: ['pending', 'paid'] } },
        },
        select: { order: { select: { order_no: true } } },
      })
      if (activeOrder) return { error: 'active_order' as const, orderNo: activeOrder.order.order_no }
    }

    await getDb().product.update({
      where: { id: productId },
      data: {
        name: value.name,
        category: value.category,
        price: value.price,
        stock: value.stock,
        description: value.description,
        status: value.status,
        updated_at: databaseNow(),
      },
    })
    await replaceImages(productId, value.images)
    const removedSkuImages = await replaceSkus(productId, value.skus)
    const updatedSkus = await getSkus(productId)
    const previousById = new Map(existingSkus.map((sku) => [sku.id, sku.stock]))
    let stockChangeCount = 0
    for (const sku of updatedSkus) {
      const delta = sku.stock - (previousById.get(sku.id) ?? 0)
      if (delta !== 0) {
        stockChangeCount += 1
        await writeStockLog({
          product_id: productId,
          sku_id: sku.id,
          sku_name: sku.name,
          delta,
          stock_after: sku.stock,
          reason: 'adjust',
          ref: '商品编辑',
          operator: `admin:${res.locals.adminId}`,
        })
      }
    }
    for (const sku of removedSkus) {
      if (sku.stock > 0) {
        stockChangeCount += 1
        await writeStockLog({
          product_id: productId,
          sku_id: sku.id,
          sku_name: sku.name,
          delta: -sku.stock,
          stock_after: 0,
          reason: 'adjust',
          ref: '商品编辑：规格已删除',
          operator: `admin:${res.locals.adminId}`,
        })
      }
    }
    await syncProductDerivedFields(productId)

    const updated = await getDb().product.findUniqueOrThrow({
      where: { id: productId },
      select: { id: true, name: true, category: true, price: true, stock: true, status: true },
    })
    const changes: OperationChange[] = []
    if (existing.name !== updated.name) changes.push({ field: 'name', before: existing.name, after: updated.name })
    if (existing.category !== updated.category) changes.push({ field: 'category', before: existing.category, after: updated.category })
    if (existing.price !== Number(updated.price)) changes.push({ field: 'price', before: existing.price, after: Number(updated.price) })
    if (existing.stock !== updated.stock) changes.push({ field: 'stock', before: existing.stock, after: updated.stock })
    if (existing.status !== updated.status) changes.push({ field: 'status', before: existing.status, after: updated.status })
    if (existing.description !== value.description) {
      changes.push({ field: 'description_changed', before: false, after: true })
    }
    if (existing.images.length !== value.images.length) {
      changes.push({ field: 'images_count', before: existing.images.length, after: value.images.length })
    }
    if (existingSkus.length !== value.skus.length) {
      changes.push({ field: 'skus_count', before: existingSkus.length, after: value.skus.length })
    }
    const imagesChanged = existing.images.length !== value.images.length
      || existing.images.some((url, index) => url !== value.images[index])
    const skusChanged = existingSkus.length !== value.skus.length || value.skus.some((sku, index) => {
      const previous = sku.id === undefined ? undefined : existingSkus.find(item => item.id === Number(sku.id))
      return !previous || previous.name !== sku.name || previous.price !== sku.price || previous.stock !== sku.stock
        || previous.image !== (sku.image ?? '') || previous.sort_order !== index
    })
    const changedFields = [...new Set([
      ...changes.map(change => change.field),
      ...(imagesChanged ? ['images'] : []),
      ...(skusChanged ? ['skus'] : []),
    ])]
    await recordOperation({
      result: 'success',
      target: { type: 'product', id: updated.id, name: updated.name },
      changes,
      metadata: {
        product_id: Number(updated.id),
        changed_fields: changedFields,
        stock_change_count: stockChangeCount,
        noop: changedFields.length === 0,
      },
    })
    return { error: null, oldImages: existing.images, removedSkuImages }
  })

  if (outcome.error === 'not_found') {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['商品不存在'] })
  }
  if (outcome.error === 'sku_conflict') {
    setOperationError('conflict')
    return res.status(400).json({ errors: ['规格不属于该商品'] })
  }
  if (outcome.error === 'active_order') {
    setOperationError('conflict')
    return res.status(400).json({ errors: [`规格仍被待处理订单 ${outcome.orderNo} 引用，请先处理该订单后再删除`] })
  }

  const removedImages = outcome.oldImages.filter((url) => !value.images.includes(url))
  await deleteUploads([...removedImages, ...outcome.removedSkuImages])
  res.json({ product: await getProduct(productId) })
})

/** 上/下架 */
productsRouter.patch('/:id/status', requireAdmin, auditRoute('product', 'change_status', { type: 'product', idParam: 'id' }), async (req, res) => {
  const status = String((req.body as { status?: unknown }).status)
  if (!['on', 'off'].includes(status)) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors: ['状态不合法'] })
  }
  const existing = await inOperationTransaction(async () => {
    const product = await getDb().product.findUnique({
      where: { id: entityId(req.params.id) },
      select: { id: true, name: true, status: true },
    })
    if (!product) return undefined
    await getDb().product.update({
      where: { id: product.id },
      data: { status, updated_at: databaseNow() },
    })
    const noop = product.status === status
    await recordOperation({
      result: 'success',
      target: { type: 'product', id: product.id, name: product.name },
      changes: noop ? [] : [{ field: 'status', before: product.status, after: status }],
      metadata: { product_id: Number(product.id), noop },
    })
    return product
  })
  if (!existing) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['商品不存在'] })
  }
  res.json({ product: await getProduct(existing.id) })
})

/** 按规格原子增减库存并写 adjust 流水；库存不足返回 null，规格不存在返回 undefined */
async function adjustSkuStock(productId: EntityId, skuId: EntityId, delta: number, operator: string) {
  return inTransaction(async () => {
    const result = await getDb().productSku.updateMany({
      where: {
        id: entityId(skuId),
        product_id: entityId(productId),
        ...(delta < 0 ? { stock: { gte: -delta } } : {}),
      },
      data: { stock: { increment: delta }, updated_at: databaseNow() },
    })
    const sku = await getDb().productSku.findFirst({
      where: { id: entityId(skuId), product_id: entityId(productId) },
    })
    if (result.count === 0) return sku ? null : undefined
    if (!sku) return undefined
    await writeStockLog({
      product_id: productId,
      sku_id: Number(skuId),
      sku_name: sku.name,
      delta,
      stock_after: sku.stock,
      reason: 'adjust',
      operator,
    })
    await syncProductDerivedFields(productId)
    return sku.stock
  })
}

/** 库存增减：仅单规格商品允许（代理到该规格）；多规格请用 PATCH /:id/skus/:skuId/stock */
productsRouter.patch('/:id/stock', requireAdmin, auditRoute('product', 'adjust_stock', { type: 'product', idParam: 'id' }), async (req, res) => {
  const { errors, value } = validateStockDelta(req.body)
  if (errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors })
  }
  const product = await getDb().product.findUnique({
    where: { id: entityId(req.params.id) },
    select: { id: true, name: true },
  })
  if (!product) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['商品不存在'] })
  }
  const skus = await getSkus(product.id)
  if (skus.length > 1) {
    setOperationError('invalid_state')
    return res.status(400).json({ errors: ['该商品有多个规格，请按规格调整库存'] })
  }
  const single = skus[0]
  if (!single) {
    setOperationError('invalid_state')
    return res.status(400).json({ errors: ['该商品没有规格，请先保存规格'] })
  }

  const result = await inOperationTransaction(async () => {
    const stock = await adjustSkuStock(product.id, single.id, value.delta, `admin:${res.locals.adminId}`)
    if (typeof stock === 'number') {
      await recordOperation({
        result: 'success',
        target: { type: 'product', id: product.id, name: product.name },
        changes: [{ field: 'stock', before: stock - value.delta, after: stock }],
        metadata: {
          product_id: Number(product.id),
          sku_id: single.id,
          stock_change_count: 1,
          noop: false,
        },
      })
    }
    return stock
  })
  if (result === undefined) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['规格不存在'] })
  }
  if (result === null) {
    setOperationError('out_of_stock')
    return res.status(400).json({ errors: ['库存不足，无法出库'] })
  }
  res.json({ product: await getProduct(product.id) })
})

/** 按规格调整库存：原子操作，库存不足时拒绝 */
productsRouter.patch('/:id/skus/:skuId/stock', requireAdmin, auditRoute('product', 'adjust_stock', { type: 'product', idParam: 'id' }), async (req, res) => {
  const { errors, value } = validateStockDelta(req.body)
  if (errors) {
    setOperationError('validation_failed')
    return res.status(400).json({ errors })
  }
  const product = await getDb().product.findUnique({
    where: { id: entityId(req.params.id) },
    select: { id: true, name: true },
  })
  if (!product) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['商品不存在'] })
  }

  const result = await inOperationTransaction(async () => {
    const stock = await adjustSkuStock(product.id, req.params.skuId, value.delta, `admin:${res.locals.adminId}`)
    if (typeof stock === 'number') {
      await recordOperation({
        result: 'success',
        target: { type: 'product', id: product.id, name: product.name },
        changes: [{ field: 'stock', before: stock - value.delta, after: stock }],
        metadata: {
          product_id: Number(product.id),
          sku_id: Number(req.params.skuId),
          stock_change_count: 1,
          noop: false,
        },
      })
    }
    return stock
  })
  if (result === undefined) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['规格不存在'] })
  }
  if (result === null) {
    setOperationError('out_of_stock')
    return res.status(400).json({ errors: ['库存不足，无法出库'] })
  }
  res.json({ product: await getProduct(product.id) })
})

/** 删除商品（图片/规格由外键级联清理，事务后删除无人引用的图片文件） */
productsRouter.delete('/:id', requireAdmin, auditRoute('product', 'delete', { type: 'product', idParam: 'id' }), async (req, res) => {
  const outcome = await inOperationTransaction(async () => {
    const product = await getDb().product.findUnique({
      where: { id: entityId(req.params.id) },
      select: { id: true, name: true },
    })
    if (!product) return undefined
    const imageUrls = await collectProductUploads(product.id)
    const result = await getDb().product.deleteMany({ where: { id: product.id } })
    if (result.count === 0) return undefined
    await recordOperation({
      result: 'success',
      target: { type: 'product', id: product.id, name: product.name },
      changes: [{ field: 'name', before: product.name, after: null }],
      metadata: { product_id: Number(product.id), deleted: 1, noop: false },
    })
    return { imageUrls }
  })
  if (!outcome) {
    setOperationError('not_found')
    return res.status(404).json({ errors: ['商品不存在'] })
  }
  await deleteUploads(outcome.imageUrls)
  res.json({ ok: true })
})
