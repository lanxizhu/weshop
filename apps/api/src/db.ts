import type { Admin, Product, Sku, SkuInput, StockLog, User } from '@weshop/shared'
import { ADMIN_PASSWORD, ADMIN_USERNAME } from './config.js'
import {
  closeDatabase,
  databaseNow,
  entityId,
  getDb,
  inTransaction,
  prisma,
  toApi,
} from './database.js'
import type { EntityId } from './database.js'
import { logger } from './logger.js'
import { getOperationId } from './operation-context.js'
import { hashPassword } from './password.js'

export { closeDatabase, databaseNow, entityId, getDb, inTransaction, prisma, toApi }

await prisma.$connect()
logger.info('Prisma 数据库连接已就绪')

export async function getImages(productId: EntityId): Promise<string[]> {
  const rows = await getDb().productImage.findMany({
    where: { product_id: entityId(productId) },
    select: { url: true },
    orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => row.url)
}

export async function getImagesForProducts(productIds: EntityId[]): Promise<Map<number, string[]>> {
  const grouped = new Map<number, string[]>()
  if (productIds.length === 0) return grouped
  const rows = await getDb().productImage.findMany({
    where: { product_id: { in: productIds.map(entityId) } },
    select: { product_id: true, url: true },
    orderBy: [{ product_id: 'asc' }, { sort_order: 'asc' }, { id: 'asc' }],
  })
  for (const row of rows) {
    const id = Number(row.product_id)
    grouped.set(id, [...(grouped.get(id) ?? []), row.url])
  }
  return grouped
}

export async function replaceImages(productId: EntityId, images: string[]): Promise<void> {
  const id = entityId(productId)
  await getDb().productImage.deleteMany({ where: { product_id: id } })
  if (images.length > 0) {
    await getDb().productImage.createMany({
      data: images.map((url, sort_order) => ({ product_id: id, url, sort_order })),
    })
  }
}

export async function getProduct(id: EntityId): Promise<Product | undefined> {
  const product = await getDb().product.findUnique({ where: { id: entityId(id) } })
  if (!product) return undefined
  return {
    ...toApi(product),
    images: await getImages(id),
    skus: await getSkus(id),
  } as Product
}

export async function getSkus(productId: EntityId): Promise<Sku[]> {
  const rows = await getDb().productSku.findMany({
    where: { product_id: entityId(productId) },
    orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
  })
  return toApi(rows)
}

export async function getSkusForProducts(productIds: EntityId[]): Promise<Map<number, Sku[]>> {
  const grouped = new Map<number, Sku[]>()
  if (productIds.length === 0) return grouped
  const rows = await getDb().productSku.findMany({
    where: { product_id: { in: productIds.map(entityId) } },
    orderBy: [{ product_id: 'asc' }, { sort_order: 'asc' }, { id: 'asc' }],
  })
  for (const row of toApi(rows)) {
    grouped.set(row.product_id, [...(grouped.get(row.product_id) ?? []), row])
  }
  return grouped
}

/** 全量替换商品规格，并返回被删除规格的图片供事务提交后清理 */
export async function replaceSkus(productId: EntityId, skus: SkuInput[]): Promise<string[]> {
  const id = entityId(productId)
  const existing = await getDb().productSku.findMany({ where: { product_id: id } })
  const keepIds = skus.filter((sku) => sku.id !== undefined).map((sku) => entityId(sku.id!))
  const removed = existing.filter((sku) => !keepIds.includes(sku.id))
  if (removed.length > 0) {
    await getDb().productSku.deleteMany({
      where: { product_id: id, id: { in: removed.map((sku) => sku.id) } },
    })
  }

  for (const [index, sku] of skus.entries()) {
    const data = {
      name: sku.name,
      price: sku.price,
      stock: sku.stock,
      image: sku.image ?? '',
      sort_order: index,
    }
    if (sku.id !== undefined) {
      await getDb().productSku.updateMany({
        where: { id: entityId(sku.id), product_id: id },
        data: { ...data, updated_at: databaseNow() },
      })
    }
    else {
      await getDb().productSku.create({ data: { ...data, product_id: id } })
    }
  }
  return removed.map((sku) => sku.image).filter(Boolean)
}

/** 把 SKU 的最低价 / 库存总和写回 products 派生字段 */
export async function syncProductDerivedFields(productId: EntityId): Promise<void> {
  const id = entityId(productId)
  const aggregate = await getDb().productSku.aggregate({
    where: { product_id: id },
    _min: { price: true },
    _sum: { stock: true },
  })
  await getDb().product.updateMany({
    where: { id },
    data: {
      ...(aggregate._min.price !== null ? { price: aggregate._min.price } : {}),
      ...(aggregate._sum.stock !== null ? { stock: aggregate._sum.stock } : {}),
      updated_at: databaseNow(),
    },
  })
}

export interface StockLogEntry {
  product_id: EntityId
  sku_id: number
  sku_name: string
  delta: number
  stock_after: number
  reason: StockLog['reason']
  ref?: string
  operator?: string
}

export async function writeStockLog(entry: StockLogEntry): Promise<void> {
  await getDb().stockLog.create({
    data: {
      product_id: entityId(entry.product_id),
      sku_id: entityId(entry.sku_id),
      sku_name: entry.sku_name,
      delta: entry.delta,
      stock_after: entry.stock_after,
      reason: entry.reason,
      ref: entry.ref ?? '',
      operator: entry.operator ?? '',
      operation_id: getOperationId(),
    },
  })
}

export async function productExists(id: EntityId): Promise<boolean> {
  return Boolean(await getDb().product.findUnique({
    where: { id: entityId(id) },
    select: { id: true },
  }))
}

export async function getUserById(id: EntityId): Promise<User | undefined> {
  const user = await getDb().user.findUnique({ where: { id: entityId(id) } })
  return user ? toApi(user) as User : undefined
}

/** 按 openid 查找或创建用户；资料字段非空时同步更新 */
export async function upsertUserByOpenid(
  openid: string,
  profile: { nick_name?: string, avatar_url?: string },
): Promise<User> {
  const nick = profile.nick_name?.trim()
  const avatar = profile.avatar_url?.trim()
  const hasProfile = Boolean(nick || avatar)
  const user = await getDb().user.upsert({
    where: { openid },
    create: {
      openid,
      nick_name: nick || '微信用户',
      avatar_url: avatar || '',
    },
    update: {
      ...(nick ? { nick_name: nick } : {}),
      ...(avatar ? { avatar_url: avatar } : {}),
      ...(hasProfile ? { updated_at: databaseNow() } : {}),
    },
  })
  return toApi(user) as User
}

const adminPublicSelect = {
  id: true,
  username: true,
  nick_name: true,
  avatar_url: true,
  status: true,
  is_super_admin: true,
  created_at: true,
  updated_at: true,
} as const

export async function getAdminById(id: EntityId): Promise<Admin | undefined> {
  const admin = await getDb().admin.findUnique({
    where: { id: entityId(id) },
    select: adminPublicSelect,
  })
  return admin ? toApi(admin) as Admin : undefined
}

export async function listAdmins(): Promise<Admin[]> {
  const admins = await getDb().admin.findMany({
    select: adminPublicSelect,
    orderBy: [{ is_super_admin: 'desc' }, { id: 'asc' }],
  })
  return toApi(admins) as Admin[]
}

export async function getAdminAuthByUsername(
  username: string,
): Promise<(Admin & { password_hash: string }) | undefined> {
  const admin = await getDb().admin.findUnique({ where: { username } })
  return admin ? toApi(admin) as Admin & { password_hash: string } : undefined
}

export async function getAdminAuthById(
  id: EntityId,
): Promise<(Admin & { password_hash: string, token_version: number }) | undefined> {
  const admin = await getDb().admin.findUnique({ where: { id: entityId(id) } })
  return admin ? toApi(admin) as Admin & { password_hash: string, token_version: number } : undefined
}

export async function updateAdminPassword(id: EntityId, passwordHash: string): Promise<void> {
  await getDb().admin.update({
    where: { id: entityId(id) },
    data: {
      password_hash: passwordHash,
      token_version: { increment: 1 },
      updated_at: databaseNow(),
    },
  })
}

export async function updateAdminProfile(
  id: EntityId,
  profile: Pick<Admin, 'username' | 'nick_name' | 'avatar_url'>,
): Promise<Admin> {
  const admin = await getDb().admin.update({
    where: { id: entityId(id) },
    data: { ...profile, updated_at: databaseNow() },
    select: adminPublicSelect,
  })
  return toApi(admin) as Admin
}

export async function updateAdminStatus(id: EntityId, status: Admin['status']): Promise<void> {
  await getDb().admin.update({
    where: { id: entityId(id) },
    data: {
      status,
      // 禁用与恢复都吊销旧令牌，避免禁用前签发的会话被再次使用
      token_version: { increment: 1 },
      updated_at: databaseNow(),
    },
  })
}

export async function deleteAdmin(id: EntityId): Promise<void> {
  await getDb().admin.delete({ where: { id: entityId(id) } })
}

export async function createAdmin(username: string, passwordHash: string, isSuperAdmin = false): Promise<Admin> {
  const admin = await getDb().admin.create({
    data: { username, nick_name: username, avatar_url: '', password_hash: passwordHash, is_super_admin: isSuperAdmin },
    select: adminPublicSelect,
  })
  return toApi(admin) as Admin
}

const adminCount = await getDb().admin.count()
if (adminCount === 0) {
  await createAdmin(ADMIN_USERNAME, await hashPassword(ADMIN_PASSWORD), true)
  logger.warn(
    `已创建初始管理员账号（username=${ADMIN_USERNAME}）；生产环境请务必通过 API_ADMIN_USERNAME/API_ADMIN_PASSWORD 覆盖默认口令`,
  )
}
