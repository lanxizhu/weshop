import type {
  UploadResource,
  UploadResourceListParams,
  UploadResourceListResult,
  UploadResourceReferenceSource,
  UploadResourceType,
} from '@weshop/shared'
import {
  ExternalLink,
  HardDrive,
  ImageOff,
  Images,
  Link2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import { useLatestRequest } from '@/hooks/use-latest-request'
import {
  cleanupUploads,
  deleteUploadResource,
  fetchUploadResources,
  onServerRecover,
} from '@/lib/api'

const PAGE_SIZE = 12
const SKELETON_CARDS = Array.from({ length: 6 }, (_, index) => `resource-card-${index}`)

const TYPE_LABELS: Record<UploadResourceType, string> = {
  avatar: '头像',
  product: '商品',
  settings: '站点',
}

const REFERENCE_LABELS: Record<UploadResourceReferenceSource, string> = {
  product_image: '商品图片',
  product_sku: '商品规格',
  order_item: '订单快照',
  user_avatar: '用户头像',
  admin_avatar: '管理员头像',
  system_setting: '当前站点设置',
  system_setting_default: '默认站点设置',
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0)
    return '-'
  if (bytes < 1024)
    return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  const unitIndex = Math.min(units.length - 1, Math.floor(Math.log(bytes / 1024) / Math.log(1024)))
  const value = bytes / 1024 ** (unitIndex + 1)
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[unitIndex]}`
}

function formatTime(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()))
    return '-'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

function formatGracePeriod(seconds: number): string {
  if (seconds > 0 && seconds % 3600 === 0)
    return `${seconds / 3600} 小时`
  if (seconds > 0 && seconds % 60 === 0)
    return `${seconds / 60} 分钟`
  return `${seconds} 秒`
}

function referenceSummary(resource: UploadResource): string {
  return resource.references
    .map(item => `${REFERENCE_LABELS[item.source]} ×${item.count}`)
    .join('、')
}

export default function Resources() {
  const [result, setResult] = useState<UploadResourceListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [type, setType] = useState<UploadResourceType | 'all'>('all')
  const [usage, setUsage] = useState<'all' | 'used' | 'unused'>('all')
  const [page, setPage] = useState(1)
  const [previewing, setPreviewing] = useState<UploadResource | null>(null)
  const [deleting, setDeleting] = useState<UploadResource | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [cleanupConfirming, setCleanupConfirming] = useState(false)
  const [cleaningUp, setCleaningUp] = useState(false)

  const listParams = useMemo<UploadResourceListParams>(() => ({
    keyword: keyword.trim(),
    type,
    usage,
    page,
    pageSize: PAGE_SIZE,
  }), [keyword, type, usage, page])

  const runLatest = useLatestRequest()
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const next = await runLatest(() => fetchUploadResources(listParams))
      if (!next)
        return
      // 删除或筛选后当前页可能已超出范围，回退一页并等待新查询
      if (next.resources.length === 0 && next.total > 0 && page > 1) {
        setPage(current => Math.max(1, current - 1))
        return
      }
      setResult(next)
      setLoading(false)
    }
    catch (error) {
      setLoading(false)
      throw error
    }
  }, [listParams, page, runLatest])

  useEffect(() => {
    const timer = setTimeout(() => {
      load().catch(error => toast.error(error instanceof Error ? error.message : '资源加载失败'))
    }, 250)
    return () => clearTimeout(timer)
  }, [load])

  useEffect(() => {
    return onServerRecover(() => {
      toast.success('服务已恢复，正在同步资源状态')
      load().catch(error => toast.error(error instanceof Error ? error.message : '资源加载失败'))
    })
  }, [load])

  async function handleDelete() {
    if (!deleting || deletingBusy)
      return
    setDeletingBusy(true)
    try {
      const { freedBytes } = await deleteUploadResource(deleting.type, deleting.objectName)
      toast.success(`资源已删除，释放 ${formatBytes(freedBytes)}`)
      setDeleting(null)
      await load()
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '资源删除失败')
      // 列表状态可能已过期；删除被引用保护拦截后立即同步最新状态
      await load().catch(() => undefined)
    }
    finally {
      setDeletingBusy(false)
    }
  }

  async function handleCleanup() {
    if (cleaningUp)
      return
    setCleaningUp(true)
    try {
      const { deleted, freedBytes } = await cleanupUploads()
      toast.success(`清理完成：删除 ${deleted} 个资源，释放 ${formatBytes(freedBytes)}`)
      setCleanupConfirming(false)
      await load()
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '资源清理失败')
    }
    finally {
      setCleaningUp(false)
    }
  }

  const resources = result?.resources ?? []
  const stats = result?.stats
  const total = result?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const gracePeriod = formatGracePeriod(result?.orphanMinAgeSeconds ?? 86400)

  const statCards = [
    { title: '资源总数', value: stats?.total.toLocaleString('zh-CN'), icon: Images },
    { title: '正在使用', value: stats?.used.toLocaleString('zh-CN'), icon: Link2 },
    { title: '未使用', value: stats?.unused.toLocaleString('zh-CN'), icon: ImageOff },
    { title: '未使用占用', value: stats ? formatBytes(stats.unusedBytes) : undefined, icon: HardDrive },
  ]

  return (
    <>
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <section className="space-y-2" aria-labelledby="resources-title">
          <h1 id="resources-title" className="text-2xl font-semibold tracking-tight">静态资源管理</h1>
          <p className="max-w-4xl text-sm leading-6 text-muted-foreground">
            统一查看头像、商品和站点图片。MinIO 生命周期只能按时间过期，不能识别商城业务引用；本页不会定时自动删除，引用状态由 API 实时核查。
          </p>
        </section>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {statCards.map(card => (
            <Card key={card.title}>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">{card.title}</CardTitle>
                <card.icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </CardHeader>
              <CardContent>
                {loading && !stats
                  ? <Skeleton className="h-8 w-24" />
                  : <div className="text-2xl font-bold">{card.value ?? '0'}</div>}
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 sm:w-72">
              <Label htmlFor="resource-keyword" className="sr-only">搜索资源文件名</Label>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="resource-keyword"
                value={keyword}
                onChange={(event) => {
                  setKeyword(event.target.value)
                  setPage(1)
                }}
                placeholder="搜索资源文件名…"
                className="pl-9"
              />
            </div>
            <Select
              value={type}
              onValueChange={(value) => {
                setType(value as UploadResourceType | 'all')
                setPage(1)
              }}
            >
              <SelectTrigger className="w-full sm:w-32" aria-label="资源类型">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部类型</SelectItem>
                <SelectItem value="avatar">头像</SelectItem>
                <SelectItem value="product">商品</SelectItem>
                <SelectItem value="settings">站点</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={usage}
              onValueChange={(value) => {
                setUsage(value as 'all' | 'used' | 'unused')
                setPage(1)
              }}
            >
              <SelectTrigger className="w-full sm:w-36" aria-label="使用状态">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部状态</SelectItem>
                <SelectItem value="used">正在使用</SelectItem>
                <SelectItem value="unused">未使用</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={loading} onClick={() => load().catch(error => toast.error(error.message))}>
              <RefreshCw className={loading ? 'animate-spin' : undefined} aria-hidden="true" />
              刷新
            </Button>
            <Button
              variant="outline"
              disabled={loading || cleaningUp || !stats || stats.cleanupEligible === 0}
              onClick={() => setCleanupConfirming(true)}
            >
              <ImageOff aria-hidden="true" />
              清理未使用资源
            </Button>
          </div>
        </div>

        {!loading && resources.length === 0
          ? (
              <Card className="items-center gap-3 py-16 text-center">
                <ImageOff className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-medium">没有找到匹配的资源</p>
                  <p className="text-sm text-muted-foreground">可调整文件名、资源类型或使用状态筛选</p>
                </div>
              </Card>
            )
          : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                {loading
                  ? SKELETON_CARDS.map(key => (
                      <Card key={key} className="gap-0 overflow-hidden py-0">
                        <Skeleton className="aspect-[4/3] w-full rounded-none" />
                        <CardContent className="space-y-3 p-4">
                          <Skeleton className="h-5 w-3/4" />
                          <Skeleton className="h-4 w-1/2" />
                          <Skeleton className="h-9 w-full" />
                        </CardContent>
                      </Card>
                    ))
                  : resources.map(resource => (
                      <Card key={resource.url} className="gap-0 overflow-hidden py-0">
                        <div className="relative aspect-[4/3] bg-muted">
                          <button
                            type="button"
                            className="block size-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            aria-label={`预览资源 ${resource.objectName}`}
                            onClick={() => setPreviewing(resource)}
                          >
                            <img
                              src={resource.url}
                              alt={resource.objectName}
                              loading="lazy"
                              className="size-full object-contain"
                            />
                          </button>
                          <div className="pointer-events-none absolute left-3 top-3 flex gap-2">
                            <Badge variant="secondary" className="border-secondary-foreground/20 shadow-sm">
                              {TYPE_LABELS[resource.type]}
                            </Badge>
                            <Badge
                              variant={resource.inUse ? 'default' : 'secondary'}
                              className={resource.inUse ? 'border-primary-foreground/30 shadow-sm' : 'border-secondary-foreground/20 shadow-sm'}
                            >
                              {resource.inUse ? '正在使用' : '未使用'}
                            </Badge>
                          </div>
                        </div>
                        <CardContent className="flex flex-1 flex-col space-y-3 p-4">
                          <div className="min-w-0">
                            <p className="truncate font-mono text-sm font-medium" title={resource.objectName}>
                              {resource.objectName}
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {formatBytes(resource.size)}
                              {' · '}
                              {formatTime(resource.lastModified)}
                            </p>
                          </div>
                          <div className="min-h-10 text-xs leading-5 text-muted-foreground">
                            {resource.inUse
                              ? (
                                  <p title={referenceSummary(resource)}>
                                    <ShieldCheck className="mr-1 inline h-3.5 w-3.5 text-primary" aria-hidden="true" />
                                    {resource.referenceCount}
                                    {' 处引用：'}
                                    {referenceSummary(resource)}
                                  </p>
                                )
                              : <p>没有业务引用，可在确认后手动删除。</p>}
                          </div>
                          <div className="mt-auto flex justify-end gap-2 border-t pt-3">
                            <Button variant="ghost" size="sm" onClick={() => setPreviewing(resource)}>
                              预览
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              disabled={resource.inUse || deletingBusy}
                              title={resource.inUse ? '资源正在使用，不可删除' : '删除未使用资源'}
                              aria-label={`删除资源 ${resource.objectName}`}
                              onClick={() => setDeleting(resource)}
                            >
                              <Trash2 aria-hidden="true" />
                              删除
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
              </div>
            )}

        <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-sm text-muted-foreground">
            当前筛选共
            {' '}
            {total}
            {' '}
            个资源 · 第
            {' '}
            {page}
            /
            {totalPages}
            {' '}
            页
            {stats && stats.cleanupEligible > 0 ? ` · ${stats.cleanupEligible} 个可通过批量清理删除` : ''}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage(current => Math.max(1, current - 1))}>
              上一页
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage(current => current + 1)}>
              下一页
            </Button>
          </div>
        </div>
      </main>

      <Dialog open={!!previewing} onOpenChange={open => !open && setPreviewing(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="break-all pr-6 font-mono text-base">{previewing?.objectName}</DialogTitle>
            <DialogDescription>
              {previewing ? `${TYPE_LABELS[previewing.type]}资源 · ${formatBytes(previewing.size)} · ${previewing.inUse ? '正在使用' : '未使用'}` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[60dvh] min-h-48 items-center justify-center overflow-hidden rounded-lg bg-muted">
            {previewing && <img src={previewing.url} alt={previewing.objectName} className="max-h-[60dvh] max-w-full object-contain" />}
          </div>
          {previewing && <p className="break-all rounded-md bg-muted px-3 py-2 font-mono text-xs">{previewing.url}</p>}
          <DialogFooter>
            {previewing && (
              <Button variant="outline" asChild>
                <a href={previewing.url} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden="true" />
                  打开原图
                </a>
              </Button>
            )}
            <Button onClick={() => setPreviewing(null)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={open => !open && !deletingBusy && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除这个资源？</AlertDialogTitle>
            <AlertDialogDescription>
              将永久删除「
              {deleting?.objectName}
              」，释放
              {' '}
              {formatBytes(deleting?.size ?? 0)}
              。服务端会在删除前重新检查全部业务引用；如已开始使用将拒绝删除。此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingBusy}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deletingBusy}
              onClick={(event) => {
                event.preventDefault()
                void handleDelete()
              }}
            >
              {deletingBusy && <Spinner />}
              {deletingBusy ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={cleanupConfirming} onOpenChange={open => !cleaningUp && setCleanupConfirming(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>批量清理未使用资源？</AlertDialogTitle>
            <AlertDialogDescription>
              将扫描三个 MinIO 图片桶，仅删除已上传超过
              {' '}
              {gracePeriod}
              {' '}
              且没有业务引用的对象。商品图片、规格、订单快照、系统设置、管理员或用户头像均被纳入检查；每批删除前会再次复核。当前有
              {' '}
              {stats?.cleanupEligible ?? 0}
              {' '}
              个资源符合条件，此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cleaningUp}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={cleaningUp}
              onClick={(event) => {
                event.preventDefault()
                void handleCleanup()
              }}
            >
              {cleaningUp && <Spinner />}
              {cleaningUp ? '清理中…' : '开始清理'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
