import type { UploadResource, UploadResourceListResult } from '@weshop/shared'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanupUploads,
  deleteUploadResource,
  fetchUploadResources,
  onServerRecover,
} from '@/lib/api'
import Resources from './Resources'

vi.mock('@/lib/api', () => ({
  cleanupUploads: vi.fn(),
  deleteUploadResource: vi.fn(),
  fetchUploadResources: vi.fn(),
  onServerRecover: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const USED: UploadResource = {
  type: 'avatar',
  objectName: 'used.png',
  url: '/uploads/avatar/used.png',
  size: 2048,
  lastModified: '2026-12-01T08:00:00.000Z',
  inUse: true,
  referenceCount: 2,
  references: [
    { source: 'user_avatar', count: 1 },
    { source: 'admin_avatar', count: 1 },
  ],
}

const UNUSED: UploadResource = {
  type: 'product',
  objectName: 'orphan.png',
  url: '/uploads/product/orphan.png',
  size: 1024,
  lastModified: '2026-12-01T09:00:00.000Z',
  inUse: false,
  referenceCount: 0,
  references: [],
}

const RESULT: UploadResourceListResult = {
  resources: [UNUSED, USED],
  total: 2,
  page: 1,
  pageSize: 12,
  stats: {
    total: 2,
    used: 1,
    unused: 1,
    totalBytes: 3072,
    unusedBytes: 1024,
    cleanupEligible: 1,
  },
  orphanMinAgeSeconds: 86400,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(onServerRecover).mockReturnValue(() => {})
  vi.mocked(fetchUploadResources).mockResolvedValue(RESULT)
  vi.mocked(deleteUploadResource).mockResolvedValue({ deleted: true, freedBytes: UNUSED.size })
  vi.mocked(cleanupUploads).mockResolvedValue({ deleted: 1, freedBytes: UNUSED.size })
})

describe('静态资源管理', () => {
  it('使用中资源禁止删除，未使用资源确认后由 API 删除并刷新', async () => {
    render(<Resources />)

    const usedDelete = await screen.findByRole('button', { name: '删除资源 used.png' })
    expect(usedDelete).toBeDisabled()
    expect(screen.getByText(/2 处引用：/)).toHaveTextContent('用户头像 ×1、管理员头像 ×1')

    fireEvent.click(screen.getByRole('button', { name: '删除资源 orphan.png' }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))

    await waitFor(() => expect(deleteUploadResource).toHaveBeenCalledWith('product', 'orphan.png'))
    await waitFor(() => expect(fetchUploadResources).toHaveBeenCalledTimes(2))
    expect(fetchUploadResources).toHaveBeenLastCalledWith({
      keyword: '',
      type: 'all',
      usage: 'all',
      page: 1,
      pageSize: 12,
    })
  })

  it('头像与使用状态标签采用主题配色和可见边框', async () => {
    render(<Resources />)

    const avatarTag = await screen.findByText('头像')
    const usedTag = screen.getByText('正在使用', { selector: '[data-slot="badge"]' })
    expect(avatarTag).toHaveClass('bg-secondary', 'text-secondary-foreground', 'border-secondary-foreground/20')
    expect(usedTag).toHaveClass('bg-primary', 'text-primary-foreground', 'border-primary-foreground/30')
    expect(avatarTag).not.toHaveClass('bg-background/90')
    expect(usedTag).not.toHaveClass('bg-background/90')
  })

  it('中大屏使用更紧凑的 4/5 列资源网格', async () => {
    render(<Resources />)

    const preview = await screen.findByRole('button', { name: '预览资源 orphan.png' })
    const grid = preview.closest('[data-slot="card"]')?.parentElement
    if (!grid)
      throw new Error('未找到资源网格')
    expect(grid).toHaveClass('gap-3', 'xl:grid-cols-4', '2xl:grid-cols-5')
  })

  it('批量清理仍需管理员确认并说明 24 小时宽限期', async () => {
    render(<Resources />)

    const cleanupButton = await screen.findByRole('button', { name: '清理未使用资源' })
    await waitFor(() => expect(cleanupButton).toBeEnabled())
    fireEvent.click(cleanupButton)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('已上传超过 24 小时')
    expect(dialog).toHaveTextContent('当前有 1 个资源符合条件')
    fireEvent.click(screen.getByRole('button', { name: '开始清理' }))

    await waitFor(() => expect(cleanupUploads).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(fetchUploadResources).toHaveBeenCalledTimes(2))
  })
})
