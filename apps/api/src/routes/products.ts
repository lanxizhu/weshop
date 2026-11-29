import { Router } from 'express'
import type { RequestHandler } from 'express'
import { LOW_STOCK_THRESHOLD } from '@weshop/shared'
import type { Product, ProductSortField, ProductStats, SortOrder, StockLog } from '@weshop/shared'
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
import { escapeCsvCell } from '../utils/csv.js'
import { deleteLocalUploads } from '../utils/file-cleanup.js'
import { validateProduct, validateStockDelta } from '../validate.js'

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
productsRouter.get('/export.csv', requireAdmin, async (req, res) => {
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
productsRouter.post('/batch-status', requireAdmin, async (req, res) => {
  const { ids, status } = req.body as { ids?: unknown, status?: unknown }
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isInteger(Number(id)))) {
    return res.status(400).json({ errors: ['ids 必须是非空整数数组'] })
  }
  if (!['on', 'off'].includes(String(status))) return res.status(400).json({ errors: ['状态不合法'] })
  const updated = await inTransaction(async () => {
    let count = 0
    for (const id of ids) {
      count += (await getDb().product.updateMany({
        where: { id: entityId(Number(id)) },
        data: { status: String(status), updated_at: databaseNow() },
      })).count
    }
    return count
  })
  res.json({ updated })
})

/** 收集商品占用的本地上传 URL（商品图 + 规格图），供删除后清理文件 */
async function collectProductUploads(id: number | string): Promise<string[]> {
  return [...await getImages(id), ...(await getSkus(id)).map((sku) => sku.image)].filter((url) => url.startsWith('/uploads/'))
}

/** 批量删除（product_images / product_skus 由外键级联清理，事务提交后删除无人引用的图片文件） */
productsRouter.post('/batch-delete', requireAdmin, async (req, res) => {
  const { ids } = req.body as { ids?: unknown }
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isInteger(Number(id)))) {
    return res.status(400).json({ errors: ['ids 必须是非空整数数组'] })
  }
  const imageUrls: string[] = []
  for (const id of ids) imageUrls.push(...await collectProductUploads(Number(id)))
  const deleted = await inTransaction(async () => {
    let count = 0
    for (const id of ids) count += (await getDb().product.deleteMany({ where: { id: entityId(Number(id)) } })).count
    return count
  })
  await deleteLocalUploads(imageUrls)
  res.json({ deleted })
})

/** 新建商品（规格全量写入，初始库存 > 0 的规格记 init 流水） */
productsRouter.post('/', requireAdmin, async (req, res) => {
  const { errors, value } = validateProduct(req.body)
  if (errors) return res.status(400).json({ errors })
  const productId = await inTransaction(async () => {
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
    for (const sku of await getSkus(product.id)) {
      if (sku.stock > 0) {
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
    return product.id
  })
  res.status(201).json({ product: await getProduct(productId) })
})

/** 复制商品：名称加「副本」，初始状态为下架，图片与规格一并复制（不写库存流水） */
productsRouter.post('/:id/duplicate', requireAdmin, async (req, res) => {
  const source = await getProduct(req.params.id)
  if (!source) return res.status(404).json({ errors: ['商品不存在'] })
  const id = await inTransaction(async () => {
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
    return product.id
  })
  res.status(201).json({ product: await getProduct(id) })
})

/** 更新商品（图片与规格全量替换；事务提交后清理不再被引用的图片文件） */
productsRouter.put('/:id', requireAdmin, async (req, res) => {
  const { errors, value } = validateProduct(req.body)
  if (errors) return res.status(400).json({ errors })
  if (!await productExists(req.params.id)) return res.status(404).json({ errors: ['商品不存在'] })

  const productId = entityId(req.params.id)
  const existingSkus = await getSkus(productId)
  const ownedSkuIds = new Set(existingSkus.map((sku) => sku.id))
  if (value.skus.some((sku) => sku.id !== undefined && !ownedSkuIds.has(Number(sku.id)))) {
    return res.status(400).json({ errors: ['规格不属于该商品'] })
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
    if (activeOrder) {
      return res.status(400).json({ errors: [`规格仍被待处理订单 ${activeOrder.order.order_no} 引用，请先处理该订单后再删除`] })
    }
  }

  const oldImages = await getImages(productId)
  const removedSkuImages = await inTransaction(async () => {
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
    const removed = await replaceSkus(productId, value.skus)
    const updatedSkus = await getSkus(productId)
    const previousById = new Map(existingSkus.map((sku) => [sku.id, sku.stock]))
    for (const sku of updatedSkus) {
      const delta = sku.stock - (previousById.get(sku.id) ?? 0)
      if (delta !== 0) {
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
    return removed
  })
  const removedImages = oldImages.filter((url) => !value.images.includes(url))
  await deleteLocalUploads([...removedImages, ...removedSkuImages])
  res.json({ product: await getProduct(productId) })
})

/** 上/下架 */
productsRouter.patch('/:id/status', requireAdmin, async (req, res) => {
  const status = (req.body as { status?: unknown }).status
  if (!['on', 'off'].includes(String(status))) return res.status(400).json({ errors: ['状态不合法'] })
  const result = await getDb().product.updateMany({
    where: { id: entityId(req.params.id) },
    data: { status: String(status), updated_at: databaseNow() },
  })
  if (result.count === 0) return res.status(404).json({ errors: ['商品不存在'] })
  res.json({ product: await getProduct(req.params.id) })
})

/** 按规格原子增减库存并写 adjust 流水；库存不足返回 null，规格不存在返回 undefined */
async function adjustSkuStock(productId: number | string, skuId: number | string, delta: number, operator: string) {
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
productsRouter.patch('/:id/stock', requireAdmin, async (req, res) => {
  const { errors, value } = validateStockDelta(req.body)
  if (errors) return res.status(400).json({ errors })
  if (!await productExists(req.params.id)) return res.status(404).json({ errors: ['商品不存在'] })
  const skus = await getSkus(req.params.id)
  if (skus.length > 1) return res.status(400).json({ errors: ['该商品有多个规格，请按规格调整库存'] })
  const single = skus[0]
  if (!single) return res.status(400).json({ errors: ['该商品没有规格，请先保存规格'] })

  const result = await adjustSkuStock(req.params.id, single.id, value.delta, `admin:${res.locals.adminId}`)
  if (result === null) return res.status(400).json({ errors: ['库存不足，无法出库'] })
  res.json({ product: await getProduct(req.params.id) })
})

/** 按规格调整库存：原子操作，库存不足时拒绝 */
productsRouter.patch('/:id/skus/:skuId/stock', requireAdmin, async (req, res) => {
  const { errors, value } = validateStockDelta(req.body)
  if (errors) return res.status(400).json({ errors })
  if (!await productExists(req.params.id)) return res.status(404).json({ errors: ['商品不存在'] })

  const result = await adjustSkuStock(req.params.id, req.params.skuId, value.delta, `admin:${res.locals.adminId}`)
  if (result === undefined) return res.status(404).json({ errors: ['规格不存在'] })
  if (result === null) return res.status(400).json({ errors: ['库存不足，无法出库'] })
  res.json({ product: await getProduct(req.params.id) })
})

/** 删除商品（图片/规格由外键级联清理，事务后删除无人引用的图片文件） */
productsRouter.delete('/:id', requireAdmin, async (req, res) => {
  const imageUrls = await collectProductUploads(req.params.id)
  const result = await getDb().product.deleteMany({ where: { id: entityId(req.params.id) } })
  if (result.count === 0) return res.status(404).json({ errors: ['商品不存在'] })
  await deleteLocalUploads(imageUrls)
  res.json({ ok: true })
})
