import { describe, expect, it } from 'vitest'
import { MINIO_BUCKET_PREFIX } from '../config.js'
import {
  bucketForType,
  hasReachedCleanupAge,
  isUploadType,
  parseUploadUrl,
  UPLOAD_TYPES,
  uploadUrl,
} from './upload-storage.js'

describe('MinIO 图片类型与 URL', () => {
  it('三类图片分别映射到独立桶', () => {
    expect(UPLOAD_TYPES).toEqual(['avatar', 'product', 'settings'])
    expect(UPLOAD_TYPES.map(bucketForType)).toEqual([
      `${MINIO_BUCKET_PREFIX}-avatars`,
      `${MINIO_BUCKET_PREFIX}-products`,
      `${MINIO_BUCKET_PREFIX}-settings`,
    ])
    expect(new Set(UPLOAD_TYPES.map(bucketForType)).size).toBe(3)
  })

  it('类型化 URL 可安全还原为桶和对象名', () => {
    for (const type of UPLOAD_TYPES) {
      const url = uploadUrl(type, '123e4567-e89b-42d3-a456-426614174000.png')
      expect(parseUploadUrl(url)).toEqual({
        type,
        bucket: bucketForType(type),
        objectName: '123e4567-e89b-42d3-a456-426614174000.png',
        url,
      })
    }
  })

  it('刚上传的对象在孤儿清理宽限期内不可删除', () => {
    const now = Date.parse('2026-12-01T12:00:00.000Z')
    const justUploaded = new Date(now - 60 * 1000)
    const oldObject = new Date(now - 25 * 3600 * 1000)
    expect(hasReachedCleanupAge(justUploaded, 24 * 3600, now)).toBe(false)
    expect(hasReachedCleanupAge(oldObject, 24 * 3600, now)).toBe(true)
    expect(hasReachedCleanupAge(justUploaded, 0, now)).toBe(true)
    expect(hasReachedCleanupAge(new Date(Number.NaN), 0, now)).toBe(false)
  })

  it('拒绝旧路径、任意外链、未知桶和路径穿越', () => {
    const rejected = [
      '/uploads/legacy.png',
      'https://example.com/upload.png',
      '/uploads/unknown/a.png',
      '/uploads/avatar/../secret.png',
      '/uploads/avatar/a.png/extra',
      '/uploads/avatar/a.svg',
      '/uploads/avatar/a.png?x=1',
    ]
    for (const url of rejected) expect(parseUploadUrl(url)).toBeNull()
    expect(isUploadType('avatar')).toBe(true)
    expect(isUploadType('other')).toBe(false)
  })
})
