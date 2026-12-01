import type { Admin } from '@weshop/shared'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminSessionProvider } from '@/components/admin-session-provider'
import { useAdminSession } from '@/lib/admin-session'
import { fetchAdminMe } from '@/lib/api'

vi.mock('@/lib/api', () => ({
  fetchAdminMe: vi.fn(),
}))

const ADMIN: Admin = {
  id: 1,
  username: 'admin',
  nick_name: '平台主理人',
  avatar_url: '',
  status: 'normal',
  is_super_admin: true,
  created_at: '2026-11-30 10:00:00',
  updated_at: '2026-11-30 10:00:00',
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function SessionContent() {
  const { admin, loading, error, refresh } = useAdminSession()
  return (
    <div>
      {loading ? <div>整页加载占位</div> : <div>后台用户管理内容</div>}
      <div>{admin?.nick_name}</div>
      <div>{error}</div>
      <button onClick={() => void refresh()}>刷新账号</button>
    </div>
  )
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('adminSessionProvider', () => {
  it('后台刷新账号时保留现有页面并静默更新昵称', async () => {
    const refreshed = deferred<{ admin: Admin }>()
    vi.mocked(fetchAdminMe)
      .mockResolvedValueOnce({ admin: ADMIN })
      .mockReturnValueOnce(refreshed.promise)

    render(<AdminSessionProvider><SessionContent /></AdminSessionProvider>)
    expect(await screen.findByText('后台用户管理内容')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '刷新账号' }))
    const contentKeptDuringRefresh = screen.queryByText('后台用户管理内容') !== null

    await act(async () => {
      refreshed.resolve({ admin: { ...ADMIN, nick_name: '新昵称' } })
      await refreshed.promise
    })

    expect(contentKeptDuringRefresh).toBe(true)
    expect(await screen.findByText('新昵称')).toBeInTheDocument()
    expect(screen.queryByText('整页加载占位')).not.toBeInTheDocument()
  })

  it('后台刷新失败时保留已显示账号和页面', async () => {
    vi.mocked(fetchAdminMe)
      .mockResolvedValueOnce({ admin: ADMIN })
      .mockRejectedValueOnce(new Error('网络中断'))

    render(<AdminSessionProvider><SessionContent /></AdminSessionProvider>)
    expect(await screen.findByText('后台用户管理内容')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '刷新账号' }))

    expect(await screen.findByText('网络中断')).toBeInTheDocument()
    expect(screen.getByText('平台主理人')).toBeInTheDocument()
    expect(screen.getByText('后台用户管理内容')).toBeInTheDocument()
    expect(screen.queryByText('整页加载占位')).not.toBeInTheDocument()
  })
})
