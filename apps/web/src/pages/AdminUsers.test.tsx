import type { Admin } from '@weshop/shared'
import type { PropsWithChildren } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminSession } from '@/lib/admin-session'
import { createAdminUser, fetchAdminUsers, onServerRecover, updateAdminUserProfile, uploadImage } from '@/lib/api'
import AdminUsers from './AdminUsers'

vi.mock('@/lib/admin-session', () => ({
  useAdminSession: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  createAdminUser: vi.fn(),
  deleteAdminUser: vi.fn(),
  fetchAdminUsers: vi.fn(),
  onServerRecover: vi.fn(),
  resetAdminUserPassword: vi.fn(),
  setAdminUserStatus: vi.fn(),
  updateAdminUserProfile: vi.fn(),
  uploadImage: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({
  setToken: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: PropsWithChildren<{ to: string }>) => <a href={to}>{children}</a>,
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const NOW = '2026-11-29 10:00:00'

function makeAdmin(overrides: Partial<Admin> = {}): Admin {
  return {
    id: 1,
    username: 'admin',
    nick_name: 'admin',
    avatar_url: '',
    status: 'normal',
    is_super_admin: true,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(onServerRecover).mockReturnValue(() => {})
  vi.mocked(useAdminSession).mockReturnValue({
    admin: makeAdmin(),
    loading: false,
    error: '',
    refresh: vi.fn(),
  })
})

describe('后台用户管理', () => {
  it('普通后台账号直达页面时显示无权限且不请求账号列表', () => {
    vi.mocked(useAdminSession).mockReturnValue({
      admin: makeAdmin({ id: 2, username: 'operator', is_super_admin: false }),
      loading: false,
      error: '',
      refresh: vi.fn(),
    })

    render(<AdminUsers />)

    expect(screen.getByText('无权访问后台用户管理')).toBeInTheDocument()
    expect(fetchAdminUsers).not.toHaveBeenCalled()
  })

  it('主账号可查看列表并创建普通后台用户', async () => {
    const created = makeAdmin({ id: 2, username: 'operator_01', is_super_admin: false })
    vi.mocked(fetchAdminUsers).mockResolvedValue({ admins: [makeAdmin()], total: 1 })
    vi.mocked(createAdminUser).mockResolvedValue({ admin: created })

    render(<AdminUsers />)

    const primaryRow = (await screen.findByText('admin')).closest('tr')!
    expect(within(primaryRow).queryByRole('button', { name: '禁用' })).not.toBeInTheDocument()
    expect(within(primaryRow).queryByRole('button', { name: '删除' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '新增后台用户' }))
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: ' operator_01 ' } })
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'admin123' } })
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'admin123' } })
    fireEvent.click(screen.getByRole('button', { name: '创建用户' }))

    await waitFor(() => expect(createAdminUser).toHaveBeenCalledWith({ username: 'operator_01', password: 'admin123' }))
    expect(await screen.findByText('@operator_01')).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith('后台用户「operator_01」已创建')
  })

  it('可修改普通管理员的登录名称、昵称并上传头像', async () => {
    const original = makeAdmin({ id: 2, username: 'operator', nick_name: '运营账号', is_super_admin: false })
    const updated = { ...original, username: 'operator_new', nick_name: '新昵称', avatar_url: '/uploads/avatar.png' }
    vi.mocked(fetchAdminUsers).mockResolvedValue({ admins: [makeAdmin(), original], total: 2 })
    vi.mocked(updateAdminUserProfile).mockResolvedValue({ admin: updated })
    vi.mocked(uploadImage).mockResolvedValue('/uploads/avatar.png')

    render(<AdminUsers />)
    const row = (await screen.findByText('@operator')).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: '编辑资料' }))
    fireEvent.change(screen.getByLabelText('登录名称'), { target: { value: ' operator_new ' } })
    fireEvent.change(screen.getByLabelText('昵称'), { target: { value: ' 新昵称 ' } })
    const file = new File(['png'], 'avatar.png', { type: 'image/png' })
    fireEvent.change(document.getElementById('edit-admin-profile-avatar-file')!, { target: { files: [file] } })
    await waitFor(() => expect(uploadImage).toHaveBeenCalledWith(file, 'avatar'))
    await waitFor(() => expect(screen.getByLabelText('头像')).toHaveValue('/uploads/avatar.png'))
    fireEvent.click(screen.getByRole('button', { name: '保存资料' }))

    await waitFor(() => expect(updateAdminUserProfile).toHaveBeenCalledWith(2, {
      username: 'operator_new',
      nick_name: '新昵称',
      avatar_url: '/uploads/avatar.png',
    }))
    expect(await screen.findByText('@operator_new')).toBeInTheDocument()
    expect(screen.getByText('新昵称')).toBeInTheDocument()
  })

  it('两次密码不一致时不提交创建请求', async () => {
    vi.mocked(fetchAdminUsers).mockResolvedValue({ admins: [makeAdmin()], total: 1 })
    render(<AdminUsers />)
    await screen.findByText('admin')

    fireEvent.click(screen.getByRole('button', { name: '新增后台用户' }))
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'operator' } })
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'admin123' } })
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'admin456' } })
    fireEvent.click(screen.getByRole('button', { name: '创建用户' }))

    expect(createAdminUser).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('两次输入的密码不一致')
  })
})
