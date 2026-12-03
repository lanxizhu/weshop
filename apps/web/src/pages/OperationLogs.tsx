import type {
  OperationActorType,
  OperationJsonValue,
  OperationLog,
  OperationLogDetailResult,
  OperationLogListParams,
  OperationLogListResult,
  OperationResult,
  StockLog,
} from '@weshop/shared'
import type { FormEvent, ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Download, Eye, RefreshCw, ScrollText, Search, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useLatestRequest } from '@/hooks/use-latest-request'
import { useAdminSession } from '@/lib/admin-session'
import {
  downloadOperationLogsCsv,
  fetchOperationLog,
  fetchOperationLogs,
  onServerRecover,
} from '@/lib/api'

const PAGE_SIZE = 20
const SKELETON_ROWS = Array.from({ length: 6 }, (_, index) => `operation-log-row-${index}`)
const SKELETON_CELLS = Array.from({ length: 7 }, (_, index) => `operation-log-cell-${index}`)
const DETAIL_SKELETONS = Array.from({ length: 4 }, (_, index) => `operation-log-detail-${index}`)

const ACTOR_LABELS: Record<OperationActorType, string> = {
  admin: '管理员',
  user: '买家用户',
  system: '系统任务',
  anonymous: '匿名',
}

const RESULT_META: Record<OperationResult, { label: string, variant: 'default' | 'secondary' | 'destructive' }> = {
  success: { label: '成功', variant: 'default' },
  failure: { label: '失败', variant: 'destructive' },
  partial: { label: '部分完成', variant: 'secondary' },
}

const MODULE_LABELS: Record<string, string> = {
  auth: '认证',
  product: '商品',
  category: '分类',
  cart: '购物车',
  order: '订单',
  shipment: '快递',
  address: '地址',
  user: '用户',
  admin: '后台账号',
  settings: '系统设置',
  shipping_integration: '快递对接',
  resource: '资源',
  operation_log: '操作日志',
}

const ACTION_LABELS: Record<string, string> = {
  admin_login: '管理员登录',
  user_login: '用户登录',
  change_password: '修改密码',
  create: '新增',
  update: '更新',
  update_profile: '修改资料',
  update_quantity: '修改数量',
  update_defaults: '保存默认快照',
  restore_defaults: '恢复默认快照',
  duplicate: '复制',
  delete: '删除',
  change_status: '变更状态',
  batch_change_status: '批量变更状态',
  batch_delete: '批量删除',
  adjust_stock: '调整库存',
  export: '导出',
  reorder: '排序',
  add: '加购',
  pay: '支付',
  cancel: '取消',
  confirm: '确认收货',
  ship: '发货',
  refresh: '刷新',
  set_default: '设为默认',
  reset_password: '重置密码',
  upload: '上传',
  cleanup: '清理',
}

const STOCK_REASON_LABELS: Record<StockLog['reason'], string> = {
  init: '初始入库',
  order: '订单出库',
  cancel: '取消回补',
  adjust: '人工调整',
}

interface DraftFilters {
  actorType: OperationActorType | 'all'
  actorId: string
  module: string
  action: string
  result: OperationResult | 'all'
  targetType: string
  targetId: string
  requestId: string
  startDate: string
  endDate: string
  keyword: string
}

const EMPTY_DRAFT: DraftFilters = {
  actorType: 'all',
  actorId: '',
  module: '',
  action: '',
  result: 'all',
  targetType: '',
  targetId: '',
  requestId: '',
  startDate: '',
  endDate: '',
  keyword: '',
}

function formatTime(value: string | null): string {
  return value ? value.replace('T', ' ').slice(0, 19) : '-'
}

function formatJsonValue(value: OperationJsonValue): string {
  if (value === null)
    return '空'
  if (typeof value === 'boolean')
    return value ? '是' : '否'
  if (typeof value === 'string')
    return value || '（空字符串）'
  if (typeof value === 'number')
    return String(value)
  return JSON.stringify(value)
}

function actorSummary(log: OperationLog): string {
  const name = log.actor_name || '未命名'
  return `${ACTOR_LABELS[log.actor_type]} · ${name}${log.actor_id === null ? '' : `（ID ${log.actor_id}）`}`
}

function targetSummary(log: OperationLog): string {
  if (!log.target_type && !log.target_id && !log.target_name)
    return '-'
  const name = log.target_name || '无名称快照'
  const type = log.target_type || '未知类型'
  return `${name} · ${type}${log.target_id ? ` / ${log.target_id}` : ''}`
}

function InfoRow({ label, children }: { label: string, children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2 text-sm sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-all sm:text-right">{children}</dd>
    </div>
  )
}

function OperationLogDetailDrawer({ log, onClose }: { log: OperationLog | null, onClose: () => void }) {
  if (!log)
    return null
  return <OperationLogDetailContent key={log.id} log={log} onClose={onClose} />
}

function OperationLogDetailContent({ log, onClose }: { log: OperationLog, onClose: () => void }) {
  const [detail, setDetail] = useState<OperationLogDetailResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchOperationLog(log.id)
      .then((result) => {
        if (!cancelled)
          setDetail(result)
      })
      .catch((reason: unknown) => {
        if (!cancelled)
          setError(reason instanceof Error ? reason.message : '操作日志详情加载失败')
      })
      .finally(() => {
        if (!cancelled)
          setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [log.id, retry])

  const current = detail?.log ?? log
  const resultMeta = RESULT_META[current.result]

  return (
    <Drawer direction="right" open onOpenChange={open => !open && onClose()}>
      <DrawerContent className="sm:max-w-2xl">
        <DrawerHeader className="border-b">
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DrawerTitle>
              {MODULE_LABELS[current.module] ?? current.module}
              {' · '}
              {ACTION_LABELS[current.action] ?? current.action}
            </DrawerTitle>
            <Badge variant={resultMeta.variant}>{resultMeta.label}</Badge>
          </div>
          <DrawerDescription className="break-all font-mono text-xs">{current.id}</DrawerDescription>
        </DrawerHeader>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-4">
          <section>
            <h3 className="mb-2 text-sm font-medium">基本信息</h3>
            <dl className="divide-y rounded-lg border px-4">
              <InfoRow label="操作时间">{formatTime(current.created_at)}</InfoRow>
              <InfoRow label="操作者">{actorSummary(current)}</InfoRow>
              <InfoRow label="操作对象">{targetSummary(current)}</InfoRow>
              <InfoRow label="请求 ID"><span className="font-mono text-xs">{current.request_id || '-'}</span></InfoRow>
              <InfoRow label="请求方法">{current.http_method || '-'}</InfoRow>
              <InfoRow label="路由模板"><span className="font-mono text-xs">{current.route || '-'}</span></InfoRow>
              <InfoRow label="IP"><span className="font-mono text-xs">{current.ip || '-'}</span></InfoRow>
              <InfoRow label="User-Agent">{current.user_agent || '-'}</InfoRow>
            </dl>
          </section>

          {error && (
            <div role="alert" className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
              <p className="text-destructive">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoading(true)
                  setError('')
                  setRetry(value => value + 1)
                }}
              >
                重试加载详情
              </Button>
            </div>
          )}

          {loading
            ? (
                <div className="space-y-3" aria-label="正在加载操作日志详情">
                  {DETAIL_SKELETONS.map(key => <Skeleton key={key} className="h-24 w-full" />)}
                </div>
              )
            : detail && (
              <>
                {(detail.log.error_code || detail.log.error_message) && (
                  <section className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
                    <h3 className="text-sm font-medium text-destructive">安全错误原因</h3>
                    <p className="font-mono text-xs">{detail.log.error_code || '-'}</p>
                    <p className="text-sm">{detail.log.error_message || '无公开错误说明'}</p>
                  </section>
                )}

                <section>
                  <h3 className="mb-2 text-sm font-medium">字段前后值</h3>
                  {detail.log.changes.length === 0
                    ? <p className="rounded-lg border px-4 py-6 text-center text-sm text-muted-foreground">本次操作没有字段变更记录</p>
                    : (
                        <div className="overflow-x-auto rounded-lg border">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>字段</TableHead>
                                <TableHead>变更前</TableHead>
                                <TableHead>变更后</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {detail.log.changes.map(change => (
                                <TableRow key={change.field}>
                                  <TableCell className="font-mono text-xs">{change.field}</TableCell>
                                  <TableCell className="max-w-48 break-all">{formatJsonValue(change.before)}</TableCell>
                                  <TableCell className="max-w-48 break-all">{formatJsonValue(change.after)}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                </section>

                <section>
                  <h3 className="mb-2 text-sm font-medium">业务摘要</h3>
                  {Object.keys(detail.log.metadata).length === 0
                    ? <p className="rounded-lg border px-4 py-6 text-center text-sm text-muted-foreground">本次操作没有业务摘要</p>
                    : (
                        <dl className="divide-y rounded-lg border px-4">
                          {Object.entries(detail.log.metadata).map(([key, value]) => (
                            <InfoRow key={key} label={key}>{formatJsonValue(value)}</InfoRow>
                          ))}
                        </dl>
                      )}
                </section>

                <section>
                  <h3 className="mb-2 text-sm font-medium">
                    关联库存流水（
                    {detail.stockLogs.length}
                    ）
                  </h3>
                  {detail.stockLogs.length === 0
                    ? <p className="rounded-lg border px-4 py-6 text-center text-sm text-muted-foreground">本次操作没有关联库存流水</p>
                    : (
                        <div className="space-y-2">
                          {detail.stockLogs.map(stock => (
                            <div key={stock.id} className="rounded-lg border p-3 text-sm">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="break-all font-medium">{stock.sku_name || '（已删除规格）'}</p>
                                  <p className="mt-1 text-xs text-muted-foreground">
                                    {STOCK_REASON_LABELS[stock.reason] ?? stock.reason}
                                    {' · 商品 ID '}
                                    {stock.product_id}
                                    {' · SKU ID '}
                                    {stock.sku_id}
                                  </p>
                                </div>
                                <span className={`shrink-0 font-semibold ${stock.delta > 0 ? 'text-emerald-600' : 'text-destructive'}`}>
                                  {stock.delta > 0 ? `+${stock.delta}` : stock.delta}
                                </span>
                              </div>
                              <p className="mt-2 text-xs text-muted-foreground">
                                变动后库存
                                {' '}
                                {stock.stock_after}
                                {' '}
                                ·
                                {' '}
                                {formatTime(stock.created_at)}
                                {stock.ref ? ` · 单号 ${stock.ref}` : ''}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                </section>
              </>
            )}
        </div>

        <DrawerFooter>
          <DrawerClose asChild>
            <Button variant="outline">关闭</Button>
          </DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}

export default function OperationLogs() {
  const { admin, loading: sessionLoading, error: sessionError } = useAdminSession()
  const isSuperAdmin = admin?.is_super_admin === true
  const [draft, setDraft] = useState<DraftFilters>(EMPTY_DRAFT)
  const [filters, setFilters] = useState<OperationLogListParams>({})
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<OperationLogListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedLog, setSelectedLog] = useState<OperationLog | null>(null)
  const [exporting, setExporting] = useState(false)
  const runLatest = useLatestRequest()

  const listParams = useMemo<OperationLogListParams>(() => ({
    ...filters,
    page,
    pageSize: PAGE_SIZE,
  }), [filters, page])

  const load = useCallback(async () => {
    if (!isSuperAdmin)
      return
    setLoading(true)
    setError('')
    try {
      const next = await runLatest(() => fetchOperationLogs(listParams))
      if (!next)
        return
      if (next.logs.length === 0 && next.total > 0 && page > 1) {
        setPage(current => Math.max(1, current - 1))
        return
      }
      setResult(next)
      setLoading(false)
    }
    catch (reason) {
      setLoading(false)
      setError(reason instanceof Error ? reason.message : '操作日志加载失败')
    }
  }, [isSuperAdmin, listParams, page, runLatest])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!isSuperAdmin)
      return
    return onServerRecover(() => {
      toast.success('服务已恢复，正在同步操作日志')
      void load()
    })
  }, [isSuperAdmin, load])

  function setDraftField<K extends keyof DraftFilters>(field: K, value: DraftFilters[K]) {
    setDraft(current => ({ ...current, [field]: value }))
  }

  function handleSearch(event: FormEvent) {
    event.preventDefault()
    const actorId = draft.actorId.trim()
    if (actorId && (!/^[1-9]\d*$/.test(actorId) || !Number.isSafeInteger(Number(actorId)))) {
      toast.error('操作者 ID 必须是正安全整数')
      return
    }
    if (draft.startDate && draft.endDate && draft.startDate > draft.endDate) {
      toast.error('开始日期不能晚于结束日期')
      return
    }
    setPage(1)
    setFilters({
      actorType: draft.actorType === 'all' ? undefined : draft.actorType,
      actorId: actorId ? Number(actorId) : undefined,
      module: draft.module.trim() || undefined,
      action: draft.action.trim() || undefined,
      result: draft.result === 'all' ? undefined : draft.result,
      targetType: draft.targetType.trim() || undefined,
      targetId: draft.targetId.trim() || undefined,
      requestId: draft.requestId.trim() || undefined,
      startDate: draft.startDate || undefined,
      endDate: draft.endDate || undefined,
      keyword: draft.keyword.trim() || undefined,
    })
  }

  function handleReset() {
    setDraft({ ...EMPTY_DRAFT })
    setFilters({})
    setPage(1)
  }

  async function handleExport() {
    if (exporting)
      return
    setExporting(true)
    try {
      await downloadOperationLogsCsv(filters)
      toast.success('操作日志 CSV 已导出，本次导出已记入审计')
    }
    catch (reason) {
      toast.error(reason instanceof Error ? reason.message : '操作日志导出失败')
    }
    finally {
      setExporting(false)
    }
  }

  if (sessionLoading) {
    return (
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-72 w-full" />
      </main>
    )
  }

  if (!isSuperAdmin) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
        <h1 className="mt-4 text-2xl font-semibold">无权访问操作日志</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {sessionError || '此页面仅允许主管理员访问，API 也会校验主管理员权限。'}
        </p>
        <Button asChild className="mt-6"><Link to="/">返回商品管理</Link></Button>
      </main>
    )
  }

  const logs = result?.logs ?? []
  const total = result?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <>
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <section className="flex flex-wrap items-start justify-between gap-4" aria-labelledby="operation-logs-title">
          <div className="space-y-2">
            <h1 id="operation-logs-title" className="text-2xl font-semibold tracking-tight">操作日志</h1>
            <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
              查询服务端审计事件及其安全前后值。对象删除后仍保留名称快照；CSV 最多导出当前筛选下最新 5000 条。
            </p>
          </div>
          <Button variant="outline" disabled={exporting} onClick={() => void handleExport()}>
            {exporting ? <Spinner /> : <Download aria-hidden="true" />}
            {exporting ? '导出中…' : '导出 CSV'}
          </Button>
        </section>

        <form className="rounded-lg border bg-card p-4" onSubmit={handleSearch}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="operation-log-keyword">关键词</Label>
              <Input
                id="operation-log-keyword"
                value={draft.keyword}
                maxLength={100}
                onChange={event => setDraftField('keyword', event.target.value)}
                placeholder="操作者、对象、事件代码或请求 ID"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-start-date">开始日期</Label>
              <Input id="operation-log-start-date" type="date" value={draft.startDate} onChange={event => setDraftField('startDate', event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-end-date">结束日期</Label>
              <Input id="operation-log-end-date" type="date" value={draft.endDate} onChange={event => setDraftField('endDate', event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-request-id">请求 ID</Label>
              <Input id="operation-log-request-id" className="font-mono text-xs" value={draft.requestId} maxLength={36} onChange={event => setDraftField('requestId', event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-actor-type">操作者类型</Label>
              <Select value={draft.actorType} onValueChange={value => setDraftField('actorType', value as OperationActorType | 'all')}>
                <SelectTrigger id="operation-log-actor-type" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部类型</SelectItem>
                  <SelectItem value="admin">管理员</SelectItem>
                  <SelectItem value="user">买家用户</SelectItem>
                  <SelectItem value="system">系统任务</SelectItem>
                  <SelectItem value="anonymous">匿名</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-actor-id">操作者 ID</Label>
              <Input id="operation-log-actor-id" inputMode="numeric" value={draft.actorId} onChange={event => setDraftField('actorId', event.target.value)} placeholder="正整数" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-module">模块代码</Label>
              <Input id="operation-log-module" className="font-mono text-xs" value={draft.module} maxLength={32} onChange={event => setDraftField('module', event.target.value)} placeholder="如 product" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-action">动作代码</Label>
              <Input id="operation-log-action" className="font-mono text-xs" value={draft.action} maxLength={64} onChange={event => setDraftField('action', event.target.value)} placeholder="如 update" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-result">操作结果</Label>
              <Select value={draft.result} onValueChange={value => setDraftField('result', value as OperationResult | 'all')}>
                <SelectTrigger id="operation-log-result" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部结果</SelectItem>
                  <SelectItem value="success">成功</SelectItem>
                  <SelectItem value="failure">失败</SelectItem>
                  <SelectItem value="partial">部分完成</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="operation-log-target-type">对象类型</Label>
              <Input id="operation-log-target-type" className="font-mono text-xs" value={draft.targetType} maxLength={32} onChange={event => setDraftField('targetType', event.target.value)} placeholder="如 order" />
            </div>
            <div className="space-y-2 xl:col-span-2">
              <Label htmlFor="operation-log-target-id">对象 ID</Label>
              <Input id="operation-log-target-id" className="font-mono text-xs" value={draft.targetId} maxLength={255} onChange={event => setDraftField('targetId', event.target.value)} />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={handleReset}>重置筛选</Button>
            <Button type="submit">
              <Search aria-hidden="true" />
              查询
            </Button>
          </div>
        </form>

        {error
          ? (
              <Card role="alert" className="items-center gap-3 border-destructive/40 px-6 py-12 text-center">
                <ScrollText className="h-10 w-10 text-destructive" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-medium">操作日志加载失败</p>
                  <p className="text-sm text-muted-foreground">{error}</p>
                </div>
                <Button variant="outline" onClick={() => void load()}>
                  <RefreshCw aria-hidden="true" />
                  重试
                </Button>
              </Card>
            )
          : (
              <Card className="overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
                  <p className="text-sm text-muted-foreground">按操作时间倒序排列，点击详情查看安全审计内容</p>
                  <Button variant="ghost" size="sm" disabled={loading} onClick={() => void load()}>
                    <RefreshCw className={loading ? 'animate-spin' : undefined} aria-hidden="true" />
                    刷新
                  </Button>
                </div>
                <div className="overflow-x-auto">
                  <Table className="min-w-[1180px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>时间</TableHead>
                        <TableHead>操作者</TableHead>
                        <TableHead>模块 / 动作</TableHead>
                        <TableHead>操作对象</TableHead>
                        <TableHead>结果</TableHead>
                        <TableHead>请求 ID</TableHead>
                        <TableHead className="text-right">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {loading
                        ? SKELETON_ROWS.map(row => (
                            <TableRow key={row}>
                              {SKELETON_CELLS.map(cell => <TableCell key={`${row}-${cell}`}><Skeleton className="h-5 w-full max-w-36" /></TableCell>)}
                            </TableRow>
                          ))
                        : logs.length === 0
                          ? (
                              <TableRow>
                                <TableCell colSpan={7} className="h-40 text-center">
                                  <div className="space-y-2 text-muted-foreground">
                                    <ScrollText className="mx-auto h-8 w-8" aria-hidden="true" />
                                    <p>暂无匹配的操作日志</p>
                                    <p className="text-xs">可调整筛选条件后重新查询</p>
                                  </div>
                                </TableCell>
                              </TableRow>
                            )
                          : logs.map(log => (
                              <TableRow key={log.id}>
                                <TableCell className="whitespace-nowrap text-muted-foreground">{formatTime(log.created_at)}</TableCell>
                                <TableCell>
                                  <div className="font-medium">{log.actor_name || '未命名'}</div>
                                  <div className="mt-0.5 text-xs text-muted-foreground">
                                    {ACTOR_LABELS[log.actor_type]}
                                    {log.actor_id === null ? '' : ` · ID ${log.actor_id}`}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <div>
                                    {MODULE_LABELS[log.module] ?? log.module}
                                    {' '}
                                    ·
                                    {' '}
                                    {ACTION_LABELS[log.action] ?? log.action}
                                  </div>
                                  <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                                    {log.module}
                                    .
                                    {log.action}
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-64">
                                  <div className="truncate" title={log.target_name || undefined}>{log.target_name || '-'}</div>
                                  <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground" title={`${log.target_type ?? ''} ${log.target_id ?? ''}`}>
                                    {log.target_type || '-'}
                                    {log.target_id ? ` / ${log.target_id}` : ''}
                                  </div>
                                </TableCell>
                                <TableCell><Badge variant={RESULT_META[log.result].variant}>{RESULT_META[log.result].label}</Badge></TableCell>
                                <TableCell className="max-w-52">
                                  <span className="block truncate font-mono text-xs" title={log.request_id ?? undefined}>{log.request_id || '-'}</span>
                                </TableCell>
                                <TableCell className="text-right">
                                  <Button variant="ghost" size="sm" onClick={() => setSelectedLog(log)}>
                                    <Eye aria-hidden="true" />
                                    详情
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-sm text-muted-foreground">
                    共
                    {total}
                    {' '}
                    条 · 第
                    {page}
                    /
                    {totalPages}
                    {' '}
                    页
                  </span>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage(current => Math.max(1, current - 1))}>上一页</Button>
                    <Button variant="outline" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage(current => current + 1)}>下一页</Button>
                  </div>
                </div>
              </Card>
            )}
      </main>

      <OperationLogDetailDrawer log={selectedLog} onClose={() => setSelectedLog(null)} />
    </>
  )
}
