import type {
  UploadResource,
  UploadResourceListResult,
  UploadResourceReference,
  UploadResourceStats,
} from '@weshop/shared'
import { Router } from 'express'
import { UPLOAD_ORPHAN_MIN_AGE_SECONDS } from '../config.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, recordOperationBestEffort } from '../operation-log.js'
import {
  hasReachedCleanupAge,
  isUploadType,
  listUploads,
  parseUploadUrl,
  uploadUrl,
} from '../services/upload-storage.js'
import type { StoredUpload } from '../services/upload-storage.js'
import {
  cleanupOrphanUploads,
  deleteUnusedUpload,
  getUploadUsages,
} from '../utils/upload-cleanup.js'

// 鉴权由 app.ts 挂载点的 requireAdmin 统一处理
export const adminUploadsRouter = Router()

function positiveQueryInteger(value: unknown, fallback: number, maximum: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback
  return Math.min(parsed, maximum)
}

function toResource(object: StoredUpload, references: UploadResourceReference[]): UploadResource {
  const referenceCount = references.reduce((sum, item) => sum + item.count, 0)
  return {
    type: object.type,
    objectName: object.objectName,
    url: object.url,
    size: object.size,
    lastModified: object.lastModified.toISOString(),
    inUse: referenceCount > 0,
    referenceCount,
    references,
  }
}

/** 三个 MinIO 桶的资源清单、使用状态及全局统计；分页和筛选在合并桶清单后进行 */
adminUploadsRouter.get('/', async (req, res) => {
  const page = positiveQueryInteger(req.query.page, 1, 1_000_000)
  const pageSize = positiveQueryInteger(req.query.pageSize, 12, 100)
  const keyword = String(req.query.keyword ?? '').trim().slice(0, 200).toLocaleLowerCase()
  const rawType = String(req.query.type ?? 'all')
  const type = isUploadType(rawType) ? rawType : 'all'
  const rawUsage = String(req.query.usage ?? 'all')
  const usage = rawUsage === 'used' || rawUsage === 'unused' ? rawUsage : 'all'

  const [objects, usages] = await Promise.all([listUploads(), getUploadUsages()])
  const resources = objects
    .map(object => toResource(object, usages.get(object.url) ?? []))
    .sort((a, b) => Date.parse(b.lastModified) - Date.parse(a.lastModified) || a.url.localeCompare(b.url))

  const stats: UploadResourceStats = {
    total: resources.length,
    used: resources.filter(item => item.inUse).length,
    unused: resources.filter(item => !item.inUse).length,
    totalBytes: resources.reduce((sum, item) => sum + item.size, 0),
    unusedBytes: resources.filter(item => !item.inUse).reduce((sum, item) => sum + item.size, 0),
    cleanupEligible: resources.filter(item =>
      !item.inUse && hasReachedCleanupAge(new Date(item.lastModified), UPLOAD_ORPHAN_MIN_AGE_SECONDS),
    ).length,
  }

  const filtered = resources.filter(item =>
    (type === 'all' || item.type === type)
    && (usage === 'all' || (usage === 'used' ? item.inUse : !item.inUse))
    && (!keyword || item.objectName.toLocaleLowerCase().includes(keyword)),
  )
  const result: UploadResourceListResult = {
    resources: filtered.slice((page - 1) * pageSize, page * pageSize),
    total: filtered.length,
    page,
    pageSize,
    stats,
    orphanMinAgeSeconds: UPLOAD_ORPHAN_MIN_AGE_SECONDS,
  }
  res.json(result)
})

/** 批量清理由宽限期保护，且每批删除前都会重新检查引用；真实失败不会被吞成成功 */
adminUploadsRouter.post('/cleanup', auditRoute('resource', 'cleanup', { type: 'upload' }), async (_req, res) => {
  const result = await cleanupOrphanUploads()
  const operationResult = result.failed === 0 ? 'success' : result.deleted > 0 ? 'partial' : 'failure'
  await recordOperationBestEffort({
    result: operationResult,
    metadata: {
      stage: 'cleanup_finished',
      requested_count: result.attempted,
      deleted_count: result.deleted,
      failed_count: result.failed,
      freed_bytes: result.freedBytes,
      partial: operationResult === 'partial',
      noop: result.attempted === 0,
    },
  })
  if (operationResult === 'failure') {
    return res.status(502).json({ ...result, errors: ['资源清理失败，请稍后重试'] })
  }
  res.json({ ...result, partial: operationResult === 'partial' })
})

/** 手动删除单个对象：正在使用时返回 409，不能仅依赖前端隐藏或禁用按钮 */
adminUploadsRouter.delete(
  '/:type/:objectName',
  auditRoute('resource', 'delete', { type: 'upload', idParam: 'objectName' }),
  async (req, res) => {
    const type = String(req.params.type)
    const objectName = String(req.params.objectName)
    const reference = isUploadType(type) ? parseUploadUrl(uploadUrl(type, objectName)) : null
    if (!reference) {
      setOperationError('not_found')
      return res.status(404).json({ errors: ['资源不存在'] })
    }

    const result = await deleteUnusedUpload(reference)
    if (result.status === 'missing') {
      setOperationError('not_found')
      return res.status(404).json({ errors: ['资源不存在或已被删除'] })
    }
    if (result.status === 'in_use') {
      setOperationError('conflict')
      const referenceCount = result.references.reduce((sum, item) => sum + item.count, 0)
      return res.status(409).json({
        errors: ['资源仍被业务数据引用，不能删除；请先解除全部引用'],
        inUse: true,
        referenceCount,
        references: result.references,
      })
    }
    await recordOperationBestEffort({
      result: 'success',
      target: { type: 'upload', id: `${type}/${objectName}`, name: objectName },
      metadata: { type, freed_bytes: result.freedBytes, stage: 'object_deleted' },
    })
    res.json({ deleted: true, freedBytes: result.freedBytes })
  },
)
