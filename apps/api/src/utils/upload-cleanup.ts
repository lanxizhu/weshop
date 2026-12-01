import { UPLOAD_ORPHAN_MIN_AGE_SECONDS } from '../config.js'
import { getDb } from '../db.js'
import { logger } from '../logger.js'
import {
  deleteUpload,
  hasReachedCleanupAge,
  isMissingUploadError,
  listUploads,
  parseUploadUrl,
} from '../services/upload-storage.js'
import type { StoredUpload, UploadReference } from '../services/upload-storage.js'

const IO_BATCH_SIZE = 16
const managedUpload = { startsWith: '/uploads/' }

async function getUploadReferences(): Promise<Set<string>> {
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
  const urls = [
    ...images.map((row) => row.url),
    ...skus.map((row) => row.image),
    ...users.map((row) => row.avatar_url),
    ...admins.map((row) => row.avatar_url),
    ...orderItems.map((row) => row.product_image),
    ...settings.map((row) => row.value),
    ...defaults.map((row) => row.value),
  ]
  return new Set(urls)
}

async function removeObject(reference: UploadReference | StoredUpload): Promise<boolean> {
  try {
    await deleteUpload(reference)
    return true
  }
  catch (error) {
    if (!isMissingUploadError(error)) {
      logger.warn(`删除 MinIO 图片失败：${reference.url}`, { error: String(error) })
    }
    return false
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
    deleted += results.filter(Boolean).length
  }
  return deleted
}

/** 仅清理超过宽限期且全库无引用的孤儿对象；每批删除前复核引用 */
export async function cleanupOrphanUploads(): Promise<{ deleted: number, freedBytes: number }> {
  const [referenced, objects] = await Promise.all([getUploadReferences(), listUploads()])
  const candidates = objects.filter(object =>
    !referenced.has(object.url) && hasReachedCleanupAge(object.lastModified, UPLOAD_ORPHAN_MIN_AGE_SECONDS)
  )

  let deleted = 0
  let freedBytes = 0
  for (let offset = 0; offset < candidates.length; offset += IO_BATCH_SIZE) {
    const latestReferences = await getUploadReferences()
    const batch = candidates
      .slice(offset, offset + IO_BATCH_SIZE)
      .filter(object => !latestReferences.has(object.url))
    const results = await Promise.all(batch.map(removeObject))
    for (const [index, removed] of results.entries()) {
      const object = batch[index]
      if (!removed || !object) continue
      deleted += 1
      freedBytes += object.size
    }
  }
  return { deleted, freedBytes }
}
