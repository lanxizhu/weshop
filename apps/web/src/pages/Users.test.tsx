import type { UserListItem } from '@weshop/shared'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchUsers, onServerRecover, updateUserProfile, uploadImage } from '@/lib/api'
import Users from './Users'

vi.mock('@/lib/api', () => ({
  fetchUsers: vi.fn(),
  onServerRecover: vi.fn(),
  setUserStatus: vi.fn(),
  updateUserProfile: vi.fn(),
  uploadImage: vi.fn(),
}))

vi.mock('@/components/user-detail-drawer', () => ({
  UserDetailDrawer: () => null,
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const NOW = '2026-11-30 10:00:00'
const USER: UserListItem = {
  id: 1,
  openid: 'dev_user_1',
  nick_name: '微信用户',
  avatar_url: '',
  status: 'normal',
  address_count: 0,
  created_at: NOW,
  updated_at: NOW,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(onServerRecover).mockReturnValue(() => {})
  vi.mocked(fetchUsers).mockResolvedValue({ users: [USER], total: 1, addressTotal: 0, page: 1, pageSize: 10 })
})

describe('小程序用户资料管理', () => {
  it('上传头像并修改昵称后同步列表', async () => {
    const updated = { ...USER, nick_name: '新昵称', avatar_url: '/uploads/user-avatar.png' }
    vi.mocked(updateUserProfile).mockResolvedValue({ user: updated })
    vi.mocked(uploadImage).mockResolvedValue('/uploads/user-avatar.png')

    render(<Users />)
    fireEvent.click(await screen.findByRole('button', { name: '编辑资料' }))
    const file = new File(['png'], 'avatar.png', { type: 'image/png' })
    fireEvent.change(document.getElementById('edit-user-profile-avatar-file')!, { target: { files: [file] } })
    await waitFor(() => expect(uploadImage).toHaveBeenCalledWith(file, 'avatar'))
    await waitFor(() => expect(screen.getByLabelText('头像')).toHaveValue('/uploads/user-avatar.png'))
    fireEvent.change(screen.getByLabelText('昵称'), { target: { value: ' 新昵称 ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存资料' }))

    await waitFor(() => expect(updateUserProfile).toHaveBeenCalledWith(1, {
      nick_name: '新昵称',
      avatar_url: '/uploads/user-avatar.png',
    }))
    expect(await screen.findByText('新昵称')).toBeInTheDocument()
    expect(screen.queryByText('微信用户')).not.toBeInTheDocument()
  })
})
