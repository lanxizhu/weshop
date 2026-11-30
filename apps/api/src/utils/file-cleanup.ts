import { promises as fs } from 'node:fs'
import path from 'node:path'
import { UPLOAD_DIR } from '../config.js'
import { getDb } from '../db.js'
import { logger } from '../logger.js'

const IO_BATCH_SIZE = 16
const localUpload = { startsWith: '/uploads/' }

async function getUploadReferences(): Promise<Set<string>> {
  const [images, skus, users, admins, orderItems, settings, defaults] = await Promise.all([
    getDb().productImage.findMany({ where: { url: localUpload }, select: { url: true } }),
    getDb().productSku.findMany({ where: { image: localUpload }, select: { image: true } }),
    getDb().user.findMany({ where: { avatar_url: localUpload }, select: { avatar_url: true } }),
    getDb().admin.findMany({ where: { avatar_url: localUpload }, select: { avatar_url: true } }),
    getDb().orderItem.findMany({ where: { product_image: localUpload }, select: { product_image: true } }),
    getDb().systemSetting.findMany({
      where: { key: { in: ['site_logo_url', 'site_favicon_url'] }, value: localUpload },
      select: { value: true },
    }),
    getDb().systemSettingDefault.findMany({
      where: { key: { in: ['site_logo_url', 'site_favicon_url'] }, value: localUpload },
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

/** 把 /uploads/xxx 解析为绝对路径；越出 UPLOAD_DIR 时返回 null（防路径穿越） */
function resolveUploadPath(url: string): string | null {
  if (!url.startsWith('/uploads/')) return null
  const root = path.resolve(UPLOAD_DIR)
  const filePath = path.resolve(root, url.slice('/uploads/'.length))
  return filePath.startsWith(root + path.sep) ? filePath : null
}

async function unlinkUpload(url: string, filePath: string): Promise<boolean> {
  try {
    await fs.unlink(filePath)
    return true
  }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
      logger.warn(`删除上传文件失败：${url}`, { error: String(e) })
    return false
  }
}

export async function deleteLocalUploads(urls: string[]): Promise<number> {
  const referenced = await getUploadReferences()
  const candidates = [...new Set(urls)]
    .map(url => ({ url, filePath: resolveUploadPath(url) }))
    .filter((item): item is { url: string, filePath: string } => item.filePath !== null && !referenced.has(item.url))

  let deleted = 0
  for (let offset = 0; offset < candidates.length; offset += IO_BATCH_SIZE) {
    const results = await Promise.all(
      candidates.slice(offset, offset + IO_BATCH_SIZE).map(item => unlinkUpload(item.url, item.filePath))
    )
    deleted += results.filter(Boolean).length
  }
  return deleted
}

/** 删除一个无人引用的本地上传文件，返回是否真正删除 */
export async function deleteLocalUpload(url: string): Promise<boolean> {
  return await deleteLocalUploads([url]) === 1
}

/** 扫描 UPLOAD_DIR，删除全库无任何引用的孤儿文件，返回删除数量与释放字节数 */
export async function cleanupOrphanUploads(): Promise<{ deleted: number, freedBytes: number }> {
  const referenced = await getUploadReferences()
  const entries = await fs.readdir(UPLOAD_DIR, { withFileTypes: true })
  const candidates = entries.filter(entry => entry.isFile() && !referenced.has(`/uploads/${entry.name}`))

  let deleted = 0
  let freedBytes = 0
  for (let offset = 0; offset < candidates.length; offset += IO_BATCH_SIZE) {
    const results = await Promise.all(
      candidates.slice(offset, offset + IO_BATCH_SIZE).map(async (entry) => {
        const filePath = path.join(UPLOAD_DIR, entry.name)
        try {
          const stat = await fs.stat(filePath)
          if (!stat.isFile()) return { deleted: false, size: 0 }
          return { deleted: await unlinkUpload(entry.name, filePath), size: stat.size }
        }
        catch {
          return { deleted: false, size: 0 }
        }
      })
    )
    for (const result of results) {
      if (!result.deleted) continue
      deleted += 1
      freedBytes += result.size
    }
  }
  return { deleted, freedBytes }
}
