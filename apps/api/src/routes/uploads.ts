import type { RequestHandler } from 'express'
import { Router } from 'express'
import multer from 'multer'
import { randomUUID } from 'node:crypto'
import { promises as fs, createReadStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { requireAdmin, requireAnyAuth } from '../auth.js'
import { logger } from '../logger.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, recordOperationBestEffort } from '../operation-log.js'
import {
  getUpload,
  isMissingUploadError,
  isUploadType,
  putUpload,
} from '../services/upload-storage.js'
import type { UploadType } from '../services/upload-storage.js'
import { hasMatchingImageSignature } from '../utils/image-sniff.js'

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
}

const upload = multer({
  // 临时文件只用于文件头校验和流式上传，绝不作为图片持久化目录
  storage: multer.diskStorage({
    destination: tmpdir(),
    filename: (_req, _file, cb) => cb(null, `weshop-${randomUUID()}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_TYPES.has(file.mimetype)) return cb(null, true)
    cb(new Error('仅支持 JPG / PNG / WebP / GIF / AVIF 图片'))
  },
})

async function hasValidImageContent(filePath: string, mimeType: string): Promise<boolean> {
  try {
    const handle = await fs.open(filePath, 'r')
    try {
      const buffer = Buffer.alloc(32)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      return hasMatchingImageSignature(buffer.subarray(0, bytesRead), mimeType)
    }
    finally {
      await handle.close()
    }
  }
  catch {
    return false
  }
}

function uploadImage(type: UploadType): RequestHandler {
  return (req, res, next) => {
    upload.single('file')(req, res, (err: unknown) => {
      if (err) {
        setOperationError('validation_failed')
        const e = err as { code?: string; message?: string }
        const msg = e.code === 'LIMIT_FILE_SIZE' ? '图片不能超过 5MB' : (e.message ?? '上传失败')
        return res.status(400).json({ errors: [msg] })
      }
      if (!req.file) {
        setOperationError('validation_failed')
        return res.status(400).json({ errors: ['未收到文件'] })
      }
      const file = req.file
      void (async () => {
        try {
          if (!(await hasValidImageContent(file.path, file.mimetype))) {
            setOperationError('validation_failed')
            return res.status(400).json({ errors: ['图片内容与声明格式不符或文件已损坏'] })
          }
          const objectName = `${randomUUID()}${EXT_BY_MIME[file.mimetype]}`
          const url = await putUpload(type, objectName, createReadStream(file.path), file.size, file.mimetype)
          // 对象已经可用，审计失败不能把实际上传成功改报为失败
          await recordOperationBestEffort({
            result: 'success',
            target: { type: 'upload', id: `${type}/${objectName}`, name: objectName },
            metadata: { type, size: file.size, stage: 'object_written' },
          })
          return res.status(201).json({ url })
        }
        finally {
          await fs.rm(file.path, { force: true }).catch((error: unknown) => {
            logger.warn('删除上传临时文件失败', { error: String(error) })
          })
        }
      })().catch(next)
    })
  }
}

export const uploadsRouter = Router()

/** 头像允许买家或管理员上传；商品与站点图片仅允许管理员上传 */
uploadsRouter.post('/avatar', requireAnyAuth, auditRoute('resource', 'upload', { type: 'upload' }), uploadImage('avatar'))
uploadsRouter.post('/product', requireAdmin, auditRoute('resource', 'upload', { type: 'upload' }), uploadImage('product'))
uploadsRouter.post('/settings', requireAdmin, auditRoute('resource', 'upload', { type: 'upload' }), uploadImage('settings'))

export const uploadsContentRouter = Router()

/** 从私有 MinIO 桶读取图片，保持现有 Web / 小程序的同源相对 URL 约定 */
uploadsContentRouter.get('/:type/:objectName', async (req, res, next) => {
  if (!isUploadType(req.params.type)) return res.status(404).json({ errors: ['图片不存在'] })
  try {
    const result = await getUpload(req.params.type, req.params.objectName)
    if (!result) return res.status(404).json({ errors: ['图片不存在'] })
    const { stream, stat } = result
    const contentTypeEntry = Object.entries(stat.metaData).find(([key]) => key.toLowerCase() === 'content-type')
    res.status(200)
    res.set({
      'Content-Type': String(contentTypeEntry?.[1] ?? 'application/octet-stream'),
      'Content-Length': stat.size,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'ETag': `"${stat.etag.replaceAll('"', '')}"`,
      'Last-Modified': stat.lastModified.toUTCString(),
    })
    try {
      await pipeline(stream, res)
    }
    catch (error) {
      if (res.headersSent) {
        res.destroy()
        return
      }
      throw error
    }
  }
  catch (error) {
    if (isMissingUploadError(error)) return res.status(404).json({ errors: ['图片不存在'] })
    next(error)
  }
})
