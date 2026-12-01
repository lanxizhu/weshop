import { createHash } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import path from 'node:path'
import { closeDatabase, prisma } from '../src/database.js'
import {
  initializeUploadStorage,
  parseUploadUrl,
  putUpload,
  statUpload,
  uploadUrl,
} from '../src/services/upload-storage.js'
import type { UploadType } from '../src/services/upload-storage.js'

interface MigrationTask {
  type: UploadType
  legacyUrl: string
  update: (url: string) => Promise<unknown>
}

interface PreparedMigrationTask extends MigrationTask {
  sourcePath: string
  sourceSize: number
  objectName: string
  contentType: string
}

const CANONICAL_OBJECT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,200}\.(?:jpg|png|webp|gif|avif)$/
const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
}

function normalizedExtension(extension: string): string {
  return extension === '.jpeg' ? '.jpg' : extension
}

function isInside(root: string, candidate: string): boolean {
  return candidate.startsWith(root + path.sep)
}

/** 支持旧静态服务可提供的查询串、百分号编码、大小写扩展名和子目录，并阻止路径穿越 */
async function prepareTask(root: string, task: MigrationTask): Promise<PreparedMigrationTask> {
  const rawUrlPath = task.legacyUrl.slice('/uploads/'.length)
  const rawPath = rawUrlPath.split(/[?#]/, 1)[0] ?? ''
  let decodedPath = ''
  try {
    decodedPath = decodeURIComponent(rawPath)
  }
  catch {
    throw new Error(`旧图片 URL 编码无效：${task.legacyUrl}`)
  }
  if (!decodedPath || decodedPath.includes('\0') || decodedPath.includes('\\')) {
    throw new Error(`旧图片路径无效：${task.legacyUrl}`)
  }

  const candidate = path.resolve(root, decodedPath)
  if (!isInside(root, candidate)) throw new Error(`旧图片路径越出上传目录：${task.legacyUrl}`)
  const extension = path.extname(decodedPath).toLowerCase()
  const contentType = MIME_BY_EXTENSION[extension]
  if (!contentType) throw new Error(`无法识别旧图片类型：${task.legacyUrl}`)

  // 规范旧文件保留原名；其他旧静态 URL 使用内容来源的确定性哈希，保证重跑幂等
  const canonical = task.legacyUrl === `/uploads/${decodedPath}` && CANONICAL_OBJECT_PATTERN.test(decodedPath)
  const objectName = canonical
    ? decodedPath
    : `${createHash('sha256').update(decodedPath).digest('hex')}${normalizedExtension(extension)}`
  const sourcePath = await fs.realpath(candidate).catch(() => {
    throw new Error(`旧图片源文件不存在：${task.legacyUrl}`)
  })
  if (!isInside(root, sourcePath)) throw new Error(`旧图片符号链接越出上传目录：${task.legacyUrl}`)
  const sourceStat = await fs.stat(sourcePath)
  if (!sourceStat.isFile()) throw new Error(`旧上传引用不是文件：${task.legacyUrl}`)
  return { ...task, sourcePath, sourceSize: sourceStat.size, objectName, contentType }
}

async function collectTasks(): Promise<MigrationTask[]> {
  const managedUpload = { startsWith: '/uploads/' }
  const [users, admins, images, skus, orderItems, settings, defaults] = await Promise.all([
    prisma.user.findMany({ where: { avatar_url: managedUpload } }),
    prisma.admin.findMany({ where: { avatar_url: managedUpload } }),
    prisma.productImage.findMany({ where: { url: managedUpload } }),
    prisma.productSku.findMany({ where: { image: managedUpload } }),
    prisma.orderItem.findMany({ where: { product_image: managedUpload } }),
    prisma.systemSetting.findMany({ where: { key: { in: ['site_logo_url', 'site_favicon_url'] }, value: managedUpload } }),
    prisma.systemSettingDefault.findMany({ where: { key: { in: ['site_logo_url', 'site_favicon_url'] }, value: managedUpload } }),
  ])
  const tasks: MigrationTask[] = []
  for (const row of users) {
    tasks.push({
      type: 'avatar', legacyUrl: row.avatar_url,
      update: url => prisma.user.update({ where: { id: row.id }, data: { avatar_url: url } }),
    })
  }
  for (const row of admins) {
    tasks.push({
      type: 'avatar', legacyUrl: row.avatar_url,
      update: url => prisma.admin.update({ where: { id: row.id }, data: { avatar_url: url } }),
    })
  }
  for (const row of images) {
    tasks.push({
      type: 'product', legacyUrl: row.url,
      update: url => prisma.productImage.update({ where: { id: row.id }, data: { url } }),
    })
  }
  for (const row of skus) {
    tasks.push({
      type: 'product', legacyUrl: row.image,
      update: url => prisma.productSku.update({ where: { id: row.id }, data: { image: url } }),
    })
  }
  for (const row of orderItems) {
    tasks.push({
      type: 'product', legacyUrl: row.product_image,
      update: url => prisma.orderItem.update({ where: { id: row.id }, data: { product_image: url } }),
    })
  }
  for (const row of settings) {
    tasks.push({
      type: 'settings', legacyUrl: row.value,
      update: url => prisma.systemSetting.update({ where: { key: row.key }, data: { value: url } }),
    })
  }
  for (const row of defaults) {
    tasks.push({
      type: 'settings', legacyUrl: row.value,
      update: url => prisma.systemSettingDefault.update({ where: { key: row.key }, data: { value: url } }),
    })
  }
  return tasks.filter(task => parseUploadUrl(task.legacyUrl) === null)
}

async function collectImageFiles(root: string): Promise<string[]> {
  const entries = await fs.readdir(root, { withFileTypes: true })
  const groups = await Promise.all(entries.map(async (entry): Promise<string[]> => {
    const entryPath = path.join(root, entry.name)
    if (entry.isDirectory()) return await collectImageFiles(entryPath)
    if (!entry.isFile() || !MIME_BY_EXTENSION[path.extname(entry.name).toLowerCase()]) return []
    return [entryPath]
  }))
  return groups.flat()
}

async function migrate(): Promise<void> {
  const configuredRoot = process.env.API_LEGACY_UPLOAD_DIR?.trim()
  if (!configuredRoot) throw new Error('请通过 API_LEGACY_UPLOAD_DIR 指定只读的旧上传目录')
  const root = await fs.realpath(path.resolve(configuredRoot))
  const rootStat = await fs.stat(root)
  if (!rootStat.isDirectory()) throw new Error('API_LEGACY_UPLOAD_DIR 必须指向目录')

  await initializeUploadStorage()
  const pendingTasks = await collectTasks()
  // 所有 URL、源文件和符号链接先统一预检，任何错误都在首次复制/更新前终止
  const tasks = await Promise.all(pendingTasks.map(task => prepareTask(root, task)))
  const verified = new Set<string>()
  let migrated = 0

  for (const task of tasks) {
    const key = `${task.type}/${task.objectName}`
    if (!verified.has(key)) {
      await putUpload(task.type, task.objectName, createReadStream(task.sourcePath), task.sourceSize, task.contentType)
      const storedStat = await statUpload(task.type, task.objectName)
      if (!storedStat || storedStat.size !== task.sourceSize) {
        throw new Error(`MinIO 对象校验失败：${task.type}/${task.objectName}`)
      }
      verified.add(key)
    }
    await task.update(uploadUrl(task.type, task.objectName))
    migrated += 1
    if (migrated % 100 === 0) console.log(`已迁移 ${migrated}/${tasks.length} 条图片引用`)
  }

  const referencedSourcePaths = new Set(tasks.map(task => task.sourcePath))
  const files = await collectImageFiles(root)
  const orphanCount = files.filter(file => !referencedSourcePaths.has(file)).length
  console.log(`迁移完成：更新 ${migrated} 条引用，复制并校验 ${verified.size} 个 MinIO 对象`)
  console.log(`旧目录另有 ${orphanCount} 个无业务引用的图片文件，未复制也未删除`)
  console.log('源文件保持原样；请完成业务回归后再按部署文档归档并移除旧卷')
}

try {
  await migrate()
}
finally {
  await closeDatabase()
}
