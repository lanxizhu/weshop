import type { Admin, OperationLog, OperationLogDetailResult, OperationLogListResult, StockLog } from '@weshop/shared'
import type { PropsWithChildren } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminSession } from '@/lib/admin-session'
import {
  downloadOperationLogsCsv,
  fetchOperationLog,
  fetchOperationLogs,
  onServerRecover,
} from '@/lib/api'
import OperationLogs from './OperationLogs'

vi.mock('@/lib/admin-session', () => ({
  useAdminSession: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  downloadOperationLogsCsv: vi.fn(),
  fetchOperationLog: vi.fn(),
  fetchOperationLogs: vi.fn(),
  onServerRecover: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: PropsWithChildren<{ to: string }>) => <a href={to}>{children}</a>,
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const ADMIN: Admin = {
  id: 1,
  username: 'admin',
  nick_name: '主管理员',
  avatar_url: '',
  status: 'normal',
  is_super_admin: true,
  created_at: '2026-12-01 08:00:00',
  updated_at: '2026-12-01 08:00:00',
}

const LOG: OperationLog = {
  id: '32d4db3c-a2c6-4f6d-b25d-cf24ea2c0d52',
  actor_type: 'admin',
  actor_id: 2,
  actor_name: '运营管理员',
  module: 'product',
  action: 'update',
  target_type: 'product',
  target_id: '9',
  target_name: '历史商品快照',
  result: 'failure',
  request_id: 'da39cb7f-df1e-4ee5-92f0-a551f214a53d',
  http_method: 'PUT',
  route: '/api/products/:id',
  error_code: 'validation_failed',
  error_message: '请求参数不符合要求',
  changes: [{ field: 'status', before: 'on', after: 'off' }],
  metadata: { affected_count: 1, reason_code: 'merchant_review' },
  ip: '127.0.0.1',
  user_agent: 'Vitest',
  created_at: '2026-12-03 10:20:30',
}

const STOCK_LOG: StockLog = {
  id: 8,
  product_id: 9,
  sku_id: 12,
  sku_name: '红色 / L',
  delta: -2,
  stock_after: 8,
  reason: 'adjust',
  ref: 'manual-check',
  operator: 'admin:2',
  operation_id: LOG.id,
  created_at: '2026-12-03 10:20:30',
}

const LIST: OperationLogListResult = {
  logs: [LOG],
  total: 1,
  page: 1,
  pageSize: 20,
}

const DETAIL: OperationLogDetailResult = {
  log: LOG,
  stockLogs: [STOCK_LOG],
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useAdminSession).mockReturnValue({
    admin: ADMIN,
    loading: false,
    error: '',
    refresh: vi.fn(),
  })
  vi.mocked(fetchOperationLogs).mockResolvedValue(LIST)
  vi.mocked(fetchOperationLog).mockResolvedValue(DETAIL)
  vi.mocked(downloadOperationLogsCsv).mockResolvedValue()
  vi.mocked(onServerRecover).mockReturnValue(() => {})
})

describe('操作日志', () => {
  it('普通管理员直达页面时不发起日志查询', () => {
    vi.mocked(useAdminSession).mockReturnValue({
      admin: { ...ADMIN, id: 2, username: 'operator', is_super_admin: false },
      loading: false,
      error: '',
      refresh: vi.fn(),
    })

    render(<OperationLogs />)

    expect(screen.getByText('无权访问操作日志')).toBeInTheDocument()
    expect(fetchOperationLogs).not.toHaveBeenCalled()
  })

  it('主管理员可查看列表、详情中的安全错误与关联库存流水', async () => {
    render(<OperationLogs />)

    expect(await screen.findByText('运营管理员')).toBeInTheDocument()
    expect(fetchOperationLogs).toHaveBeenCalledWith({ page: 1, pageSize: 20 })
    fireEvent.click(screen.getByRole('button', { name: '详情' }))

    await waitFor(() => expect(fetchOperationLog).toHaveBeenCalledWith(LOG.id))
    expect(await screen.findByText('安全错误原因')).toBeInTheDocument()
    expect(screen.getByText('validation_failed')).toBeInTheDocument()
    expect(screen.getByText('请求参数不符合要求')).toBeInTheDocument()
    expect(screen.getByText('红色 / L')).toBeInTheDocument()
    expect(screen.getByText(/变动后库存 8/)).toBeInTheDocument()
    expect(screen.getByText('/api/products/:id')).toBeInTheDocument()
  })

  it('提交结构化筛选并用相同筛选导出，导出参数不携带分页', async () => {
    render(<OperationLogs />)
    await screen.findByText('运营管理员')

    fireEvent.change(screen.getByLabelText('关键词'), { target: { value: ' 历史商品 ' } })
    fireEvent.change(screen.getByLabelText('操作者 ID'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('模块代码'), { target: { value: ' product ' } })
    fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-12-03' } })
    fireEvent.click(screen.getByRole('button', { name: '查询' }))

    await waitFor(() => expect(fetchOperationLogs).toHaveBeenCalledTimes(2))
    expect(fetchOperationLogs).toHaveBeenLastCalledWith(expect.objectContaining({
      keyword: '历史商品',
      actorId: 2,
      module: 'product',
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      page: 1,
      pageSize: 20,
    }))

    fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
    await waitFor(() => expect(downloadOperationLogsCsv).toHaveBeenCalledWith(expect.objectContaining({
      keyword: '历史商品',
      actorId: 2,
      module: 'product',
      startDate: '2026-12-01',
      endDate: '2026-12-03',
    })))
    const exportParams = vi.mocked(downloadOperationLogsCsv).mock.calls[0]![0]
    expect(exportParams.page).toBeUndefined()
    expect(exportParams.pageSize).toBeUndefined()
  })

  it('列表请求失败时展示错误并允许重试', async () => {
    vi.mocked(fetchOperationLogs)
      .mockRejectedValueOnce(new Error('数据库暂不可用'))
      .mockResolvedValueOnce({ logs: [], total: 0, page: 1, pageSize: 20 })
    render(<OperationLogs />)

    expect(await screen.findByRole('alert')).toHaveTextContent('数据库暂不可用')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('暂无匹配的操作日志')).toBeInTheDocument()
    expect(fetchOperationLogs).toHaveBeenCalledTimes(2)
  })
})
