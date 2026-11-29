import type { AdminShipment, OrderStatus, ShippingCarrierCode } from '@weshop/shared'
import { SHIPMENT_TRACK_STATE_TEXT } from '@weshop/shared'
import { Pencil, RefreshCw, Search, Truck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ShipmentFormFields } from '@/components/shipment-form-fields'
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
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useLatestRequest } from '@/hooks/use-latest-request'
import {
  fetchAdminShipment,
  fetchAdminShipments,
  onServerRecover,
  refreshAdminShipment,
  updateAdminShipment,
} from '@/lib/api'

const PAGE_SIZE = 10
const SKELETON_ROWS = Array.from({ length: 5 }, (_, i) => `shipment-row-${i}`)
const SKELETON_CELLS = Array.from({ length: 8 }, (_, i) => `shipment-cell-${i}`)
const fmtTime = (value: string | null) => value ? value.slice(0, 16) : '-'

const STATUS_TEXT: Record<OrderStatus, string> = {
  pending: '待支付',
  paid: '待发货',
  shipped: '待收货',
  completed: '已完成',
  cancelled: '已取消',
}

export default function Shipments() {
  const [shipments, setShipments] = useState<AdminShipment[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [viewingId, setViewingId] = useState<number | null>(null)
  const [detail, setDetail] = useState<AdminShipment | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [carrierCode, setCarrierCode] = useState<ShippingCarrierCode | ''>('')
  const [trackingNo, setTrackingNo] = useState('')
  const [acting, setActing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const runLatest = useLatestRequest()
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await runLatest(() => fetchAdminShipments({
        keyword: appliedKeyword || undefined,
        page,
        pageSize: PAGE_SIZE,
      }))
      if (!result)
        return
      if (result.shipments.length === 0 && result.total > 0 && page > 1) {
        setPage(current => Math.max(1, current - 1))
        return
      }
      setShipments(result.shipments)
      setTotal(result.total)
      setLoading(false)
    }
    catch (error) {
      setLoading(false)
      throw error
    }
  }, [appliedKeyword, page, runLatest])

  useEffect(() => {
    load().catch(error => toast.error(error instanceof Error ? error.message : '加载失败'))
  }, [load])

  useEffect(() => {
    return onServerRecover(() => {
      toast.success('服务已恢复，正在同步最新数据')
      load().catch(error => toast.error(error instanceof Error ? error.message : '加载失败'))
    })
  }, [load])

  useEffect(() => {
    if (viewingId == null)
      return
    let cancelled = false
    fetchAdminShipment(viewingId)
      .then(({ shipment }) => {
        if (cancelled)
          return
        setDetail(shipment)
        setCarrierCode(shipment.carrier_code)
        setTrackingNo(shipment.tracking_no)
      })
      .catch((error) => {
        if (!cancelled)
          toast.error(error instanceof Error ? error.message : '加载快递详情失败')
      })
      .finally(() => {
        if (!cancelled)
          setDetailLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [viewingId])

  function openDetail(id: number) {
    setDetail(null)
    setCarrierCode('')
    setTrackingNo('')
    setDetailLoading(true)
    setViewingId(id)
  }

  function handleSearch(event: React.FormEvent) {
    event.preventDefault()
    setAppliedKeyword(keyword.trim())
    setPage(1)
  }

  async function handleUpdate() {
    if (!detail)
      return
    if (!carrierCode || !trackingNo.trim()) {
      toast.error('请选择快递公司并填写运单号')
      return
    }
    setActing(true)
    try {
      const { shipment } = await updateAdminShipment(detail.id, {
        carrier_code: carrierCode,
        tracking_no: trackingNo.trim(),
      })
      setDetail(shipment)
      setCarrierCode(shipment.carrier_code)
      setTrackingNo(shipment.tracking_no)
      toast.success(`订单 ${shipment.order_no} 的快递信息已更新`)
      await load()
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '快递信息更新失败')
    }
    finally {
      setActing(false)
    }
  }

  async function handleRefreshTracking() {
    if (!detail)
      return
    setRefreshing(true)
    try {
      const result = await refreshAdminShipment(detail.id)
      setDetail(result.shipment)
      if (result.shipment.track_error) {
        toast.error(result.shipment.track_error)
      }
      else {
        toast.success(result.refreshed ? '真实轨迹已更新' : '仍在缓存期内，已读取最近一次查询结果')
      }
      await load()
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '轨迹刷新失败')
    }
    finally {
      setRefreshing(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <>
      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">已录单包裹</CardTitle>
              <Truck className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-8 w-20" /> : <div className="text-2xl font-bold">{total}</div>}
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            订单发货后自动生成一单一包裹记录；启用快递100对接后，可主动刷新并保存真实轨迹。
          </p>
          <form className="flex items-center gap-2" onSubmit={handleSearch}>
            <div className="relative w-72 max-w-full">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="搜索运单号、订单号或收货人…"
                value={keyword}
                onChange={event => setKeyword(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline">搜索</Button>
          </form>
        </div>

        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[20%]">运单号</TableHead>
                <TableHead>快递公司</TableHead>
                <TableHead className="w-[22%]">关联订单</TableHead>
                <TableHead>收货人</TableHead>
                <TableHead>订单状态</TableHead>
                <TableHead>轨迹状态</TableHead>
                <TableHead>发货时间</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading
                ? SKELETON_ROWS.map(row => (
                    <TableRow key={row}>
                      {SKELETON_CELLS.map(cell => (
                        <TableCell key={cell}><Skeleton className="h-5 w-full max-w-[140px]" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                : shipments.length === 0
                  ? (
                      <TableRow>
                        <TableCell colSpan={8} className="h-24 text-center text-muted-foreground">
                          {appliedKeyword ? '没有找到匹配的快递记录' : '暂无快递记录，订单发货后会显示在这里'}
                        </TableCell>
                      </TableRow>
                    )
                  : shipments.map(shipment => (
                      <TableRow key={shipment.id}>
                        <TableCell className="font-mono text-xs">{shipment.tracking_no}</TableCell>
                        <TableCell className="font-medium">{shipment.carrier_name}</TableCell>
                        <TableCell>
                          <div className="font-mono text-xs">{shipment.order_no}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">{shipment.nick_name}</div>
                        </TableCell>
                        <TableCell>
                          <div>{shipment.receiver}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">{shipment.phone}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={shipment.order_status === 'cancelled' ? 'secondary' : 'outline'}>
                            {STATUS_TEXT[shipment.order_status]}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={shipment.track_error ? 'destructive' : 'outline'}>
                            {SHIPMENT_TRACK_STATE_TEXT[shipment.track_state] ?? '未查询'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{fmtTime(shipment.shipped_at)}</TableCell>
                        <TableCell className="text-right">
                          <Button variant="ghost" size="sm" onClick={() => openDetail(shipment.id)}>
                            <Pencil className="mr-1 h-4 w-4" />
                            查看 / 修正
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
            </TableBody>
          </Table>
          <div className="flex items-center justify-between border-t px-4 py-3">
            <span className="text-sm text-muted-foreground">
              共
              {' '}
              {total}
              {' '}
              条 · 第
              {' '}
              {page}
              /
              {totalPages}
              {' '}
              页
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage(current => Math.max(1, current - 1))}
              >
                上一页
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => setPage(current => current + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        </Card>
      </main>

      <Dialog open={viewingId !== null} onOpenChange={open => !acting && !refreshing && !open && setViewingId(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>快递详情</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {detail ? `关联订单 ${detail.order_no}` : '加载中…'}
            </DialogDescription>
          </DialogHeader>

          {detailLoading || !detail
            ? (
                <div className="space-y-3">
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-20 w-full" />
                </div>
              )
            : (
                <div className="max-h-[65vh] space-y-5 overflow-y-auto pr-1">
                  <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md bg-muted/50 p-4 text-sm">
                    <div>
                      <span className="text-muted-foreground">买家：</span>
                      {detail.nick_name}
                    </div>
                    <div>
                      <span className="text-muted-foreground">订单状态：</span>
                      {STATUS_TEXT[detail.order_status]}
                    </div>
                    <div>
                      <span className="text-muted-foreground">收货人：</span>
                      {detail.receiver}
                    </div>
                    <div>
                      <span className="text-muted-foreground">联系电话：</span>
                      {detail.phone}
                    </div>
                    <div>
                      <span className="text-muted-foreground">发货时间：</span>
                      {fmtTime(detail.shipped_at)}
                    </div>
                    <div>
                      <span className="text-muted-foreground">最近修正：</span>
                      {fmtTime(detail.updated_at)}
                    </div>
                  </div>
                  <ShipmentFormFields
                    idPrefix="shipment-edit"
                    carrierCode={carrierCode}
                    trackingNo={trackingNo}
                    disabled={acting}
                    onCarrierCodeChange={setCarrierCode}
                    onTrackingNoChange={setTrackingNo}
                  />
                  <p className="text-xs text-muted-foreground">
                    修正只更新商家录单信息，不改变订单发货时间；公司或运单号变化会清空旧轨迹。
                  </p>

                  <div className="space-y-3 border-t pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-medium">真实物流轨迹</h3>
                        <p className="mt-1 text-xs text-muted-foreground">
                          最近成功同步：
                          {fmtTime(detail.track_synced_at)}
                        </p>
                      </div>
                      <Button variant="outline" size="sm" disabled={refreshing || acting} onClick={handleRefreshTracking}>
                        <RefreshCw className={`mr-1 h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                        {refreshing ? '查询中…' : '刷新轨迹'}
                      </Button>
                    </div>
                    {detail.track_error && <p className="text-sm text-destructive">{detail.track_error}</p>}
                    {detail.tracks && detail.tracks.length > 0
                      ? (
                          <ol className="max-h-56 space-y-3 overflow-y-auto border-l pl-4">
                            {detail.tracks.map(track => (
                              <li key={track.id} className="relative text-sm">
                                <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-primary" />
                                <div className="text-xs text-muted-foreground">
                                  {track.ftime || track.time}
                                  {track.status ? ` · ${track.status}` : ''}
                                </div>
                                <div>{track.context}</div>
                                {track.location && <div className="text-xs text-muted-foreground">{track.location}</div>}
                              </li>
                            ))}
                          </ol>
                        )
                      : <p className="text-sm text-muted-foreground">暂无轨迹节点，启用快递100对接后可主动查询。</p>}
                  </div>
                </div>
              )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setViewingId(null)} disabled={acting}>关闭</Button>
            <Button onClick={handleUpdate} disabled={acting || detailLoading || !detail}>
              {acting ? '保存中…' : '保存修正'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
