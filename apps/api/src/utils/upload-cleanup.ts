import type { UploadResourceReference, UploadResourceReferenceSource } from '@weshop/shared'
import { UPLOAD_ORPHAN_MIN_AGE_SECONDS } from '../config.js'
import { getDb } from '../db.js'
import { logger } from '../logger.js'
import {
  deleteUpload,
  hasReachedCleanupAge,
  isMissingUploadError,
  listUploads,
  parseUploadUrl,
  statUpload,
} from '../services/upload-storage.js'
import type { StoredUpload, UploadReference } from '../services/upload-storage.js'

const IO_BATCH_SIZE = 16
const managedUpload = { startsWith: '/uploads/' }

export type UploadUsageMap = Map<string, UploadResourceReference[]>

function addUsage(usages: UploadUsageMap, url: string, source: UploadResourceReferenceSource): void {
  const references = usages.get(url) ?? []
  const existing = references.find(item => item.source === source)
  if (existing) existing.count += 1
  else references.push({ source, count: 1 })
  usages.set(url, references)
}

/** 一次读取所有可能引用上传对象的业务表，资源列表与删除复核共用同一口径 */
export async function getUploadUsages(): Promise<UploadUsageMap> {
  const [images, skus, users, admins, orderItems, settings, defaults] = await Promise.all([
    getDb().productImage.findMany({ where: { url: managedUpload }, select: { url: true } }),
    getDb().productSku.findMany({ where: { image: managedUpload }, select: { image: true } }),
    getDb().user.findMany({ where: { avatar_url: managedUpload }, select: { avatar_url: true } }),
    getDb().admin.findMany({ where: { avatar_url: managedUpload }, select: { avatar_url: true } }),
    getDb().orderItem.findMany({ where: { product_image: managedUpload }, select: { product_image: true } }),
    getDb().systemSetting.findMany({
      where: { key: { in: ['site_logo_url', 'site_favicon_url'] }, value: managedUpload },
      select: { value: true },
    }),
    getDb().systemSettingDefault.findMany({
      where: { key: { in: ['site_logo_url', 'site_favicon_url'] }, value: managedUpload },
      select: { value: true },
    }),
  ])

  const usages: UploadUsageMap = new Map()
  const rows: Array<readonly [UploadResourceReferenceSource, string[]]> = [
    ['product_image', images.map(row => row.url)],
    ['product_sku', skus.map(row => row.image)],
    ['user_avatar', users.map(row => row.avatar_url)],
    ['admin_avatar', admins.map(row => row.avatar_url)],
    ['order_item', orderItems.map(row => row.product_image)],
    ['system_setting', settings.map(row => row.value)],
    ['system_setting_default', defaults.map(row => row.value)],
  ]
  for (const [source, urls] of rows) {
    for (const url of urls) addUsage(usages, url, source)
  }
  return usages
}

async function getUploadReferences(): Promise<Set<string>> {
  return new Set((await getUploadUsages()).keys())
}

type RemoveObjectResult = 'deleted' | 'missing' | 'failed'

async function removeObject(reference: UploadReference | StoredUpload): Promise<RemoveObjectResult> {
  try {
    await deleteUpload(reference)
    return 'deleted'
  }
  catch (error) {
    if (isMissingUploadError(error)) return 'missing'
    logger.warn(`删除 MinIO 图片失败：${reference.url}`, { error: String(error) })
    return 'failed'
  }
}

/** 删除不再被任何业务记录引用的 MinIO 图片，返回实际删除数量 */
export async function deleteUploads(urls: string[]): Promise<number> {
  const candidates = [...new Set(urls)]
    .map(parseUploadUrl)
    .filter((item): item is UploadReference => item !== null)

  let deleted = 0
  for (let offset = 0; offset < candidates.length; offset += IO_BATCH_SIZE) {
    // 每批删除前重新读取引用，避免清理期间另一个请求刚保存的图片被误删
    const referenced = await getUploadReferences()
    const batch = candidates.slice(offset, offset + IO_BATCH_SIZE).filter(item => !referenced.has(item.url))
    const results = await Promise.all(batch.map(removeObject))
    deleted += results.filter(result => result === 'deleted').length
  }
  return deleted
}

export type DeleteUnusedUploadResult =
  | { status: 'deleted', freedBytes: number, references: [] }
  | { status: 'missing', freedBytes: 0, references: [] }
  | { status: 'in_use', freedBytes: 0, references: UploadResourceReference[] }

/** 单个资源删除不受孤儿清理宽限期限制，但必须在实际删除前重新检查全部业务引用 */
export async function deleteUnusedUpload(reference: UploadReference): Promise<DeleteUnusedUploadResult> {
  let size: number
  try {
    const stat = await statUpload(reference.type, reference.objectName)
    if (!stat) return { status: 'missing', freedBytes: 0, references: [] }
    size = stat.size
  }
  catch (error) {
    if (isMissingUploadError(error)) return { status: 'missing', freedBytes: 0, references: [] }
    throw error
  }

  const references = (await getUploadUsages()).get(reference.url) ?? []
  if (references.length > 0) return { status: 'in_use', freedBytes: 0, references }

  try {
    await deleteUpload(reference)
  }
  catch (error) {
    if (isMissingUploadError(error)) return { status: 'missing', freedBytes: 0, references: [] }
    throw error
  }
  return { status: 'deleted', freedBytes: size, references: [] }
}

/** 仅清理超过宽限期且全库无引用的孤儿对象；每批删除前复核引用并保留真实失败数 */
export async function cleanupOrphanUploads(): Promise<{
  deleted: number
  freedBytes: number
  attempted: number
  failed: number
}> {
  const [referenced, objects] = await Promise.all([getUploadReferences(), listUploads()])
  const candidates = objects.filter(object =>
    !referenced.has(object.url) && hasReachedCleanupAge(object.lastModified, UPLOAD_ORPHAN_MIN_AGE_SECONDS),
  )

  let deleted = 0
  let freedBytes = 0
  let attempted = 0
  let failed = 0
  for (let offset = 0; offset < candidates.length; offset += IO_BATCH_SIZE) {
    const latestReferences = await getUploadReferences()
    const batch = candidates
      .slice(offset, offset + IO_BATCH_SIZE)
      .filter(object => !latestReferences.has(object.url))
    attempted += batch.length
    const results = await Promise.all(batch.map(removeObject))
    for (const [index, result] of results.entries()) {
      const object = batch[index]
      if (!object) continue
      if (result === 'deleted') {
        deleted += 1
        freedBytes += object.size
      }
      else if (result === 'failed') {
        failed += 1
      }
    }
  }
  return { deleted, freedBytes, attempted, failed }
}
