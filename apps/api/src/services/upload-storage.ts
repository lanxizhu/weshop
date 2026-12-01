import type { Readable } from 'node:stream'
import { Client } from 'minio'
import {
  MINIO_ACCESS_KEY,
  MINIO_BUCKET_PREFIX,
  MINIO_ENDPOINT,
  MINIO_PORT,
  MINIO_SECRET_KEY,
  MINIO_USE_SSL,
} from '../config.js'
import { logger } from '../logger.js'

export const UPLOAD_TYPES = ['avatar', 'product', 'settings'] as const
export type UploadType = typeof UPLOAD_TYPES[number]

const BUCKET_SUFFIX: Record<UploadType, string> = {
  avatar: 'avatars',
  product: 'products',
  settings: 'settings',
}

const OBJECT_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,200}\.(?:jpg|png|webp|gif|avif)$/

export interface UploadReference {
  type: UploadType
  bucket: string
  objectName: string
  url: string
}

export interface StoredUpload extends UploadReference {
  size: number
  lastModified: Date
}

export function hasReachedCleanupAge(lastModified: Date, minAgeSeconds: number, now = Date.now()): boolean {
  const modifiedAt = lastModified.getTime()
  return Number.isFinite(modifiedAt) && now - modifiedAt >= minAgeSeconds * 1000
}

let client: Client | undefined

/** 延迟创建客户端，使不触碰存储的单元测试无需启动 MinIO */
function getClient(): Client {
  if (!MINIO_ACCESS_KEY || !MINIO_SECRET_KEY) {
    throw new Error('MinIO 未配置：请设置 API_MINIO_ACCESS_KEY / API_MINIO_SECRET_KEY')
  }
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(MINIO_BUCKET_PREFIX)) {
    throw new Error('API_MINIO_BUCKET_PREFIX 只能包含小写字母、数字和连字符，且必须以字母或数字开头')
  }
  client ??= new Client({
    endPoint: MINIO_ENDPOINT,
    port: MINIO_PORT,
    useSSL: MINIO_USE_SSL,
    accessKey: MINIO_ACCESS_KEY,
    secretKey: MINIO_SECRET_KEY,
  })
  return client
}

export function isUploadType(value: string): value is UploadType {
  return (UPLOAD_TYPES as readonly string[]).includes(value)
}

export function bucketForType(type: UploadType): string {
  return `${MINIO_BUCKET_PREFIX}-${BUCKET_SUFFIX[type]}`
}

export function uploadUrl(type: UploadType, objectName: string): string {
  return `/uploads/${type}/${objectName}`
}

/** 仅解析本站类型化对象 URL；外部地址、旧本地路径和非法对象名均返回 null */
export function parseUploadUrl(url: string): UploadReference | null {
  const match = /^\/uploads\/([^/]+)\/([^/]+)$/.exec(url)
  const rawType = match?.[1]
  const objectName = match?.[2]
  if (!rawType || !objectName || !isUploadType(rawType) || !OBJECT_NAME_PATTERN.test(objectName)) return null
  return { type: rawType, bucket: bucketForType(rawType), objectName, url }
}

/** 启动时确保三个业务桶存在；并发启动时忽略其他实例已创建桶的竞态 */
export async function initializeUploadStorage(): Promise<void> {
  const storage = getClient()
  for (const type of UPLOAD_TYPES) {
    const bucket = bucketForType(type)
    if (await storage.bucketExists(bucket)) continue
    try {
      await storage.makeBucket(bucket)
    }
    catch (error) {
      const code = (error as { code?: string }).code
      if (code !== 'BucketAlreadyOwnedByYou' && code !== 'BucketAlreadyExists') throw error
    }
  }
  logger.info('MinIO 图片存储已就绪', {
    endpoint: MINIO_ENDPOINT,
    buckets: UPLOAD_TYPES.map(bucketForType),
  })
}

export async function putUpload(
  type: UploadType,
  objectName: string,
  stream: Readable,
  size: number,
  contentType: string,
): Promise<string> {
  if (!OBJECT_NAME_PATTERN.test(objectName)) throw new Error('非法图片对象名')
  await getClient().putObject(bucketForType(type), objectName, stream, size, {
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=31536000, immutable',
  })
  return uploadUrl(type, objectName)
}

export async function statUpload(type: UploadType, objectName: string) {
  if (!OBJECT_NAME_PATTERN.test(objectName)) return null
  return await getClient().statObject(bucketForType(type), objectName)
}

export async function getUpload(type: UploadType, objectName: string) {
  if (!OBJECT_NAME_PATTERN.test(objectName)) return null
  const stat = await statUpload(type, objectName)
  if (!stat) return null
  const stream = await getClient().getObject(bucketForType(type), objectName)
  return { stream, stat }
}

export function isMissingUploadError(error: unknown): boolean {
  const code = (error as { code?: string }).code
  return code === 'NoSuchKey' || code === 'NotFound'
}

export async function deleteUpload(reference: UploadReference): Promise<void> {
  await getClient().removeObject(reference.bucket, reference.objectName)
}

async function listBucket(type: UploadType): Promise<StoredUpload[]> {
  const bucket = bucketForType(type)
  const stream = getClient().listObjectsV2(bucket, '', true)
  return await new Promise<StoredUpload[]>((resolve, reject) => {
    const objects: StoredUpload[] = []
    stream.on('data', (entry) => {
      if (!entry.name) return
      objects.push({
        type,
        bucket,
        objectName: entry.name,
        url: uploadUrl(type, entry.name),
        size: entry.size,
        lastModified: entry.lastModified,
      })
    })
    stream.on('end', () => resolve(objects))
    stream.on('error', reject)
  })
}

export async function listUploads(): Promise<StoredUpload[]> {
  const groups = await Promise.all(UPLOAD_TYPES.map(listBucket))
  return groups.flat()
}
