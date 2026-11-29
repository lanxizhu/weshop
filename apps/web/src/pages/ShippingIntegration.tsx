import type {
  AdminShipment,
  ShippingIntegration as ShippingIntegrationConfig,
} from '@weshop/shared'
import { Link } from '@tanstack/react-router'
import {
  DEFAULT_TRACKING_CACHE_SECONDS,
  MAX_TRACKING_CACHE_SECONDS,
  MIN_TRACKING_CACHE_SECONDS,
  SHIPMENT_TRACK_STATE_TEXT,
} from '@weshop/shared'
import { CheckCircle2, CircleOff, ExternalLink, RefreshCw, Settings2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { Switch } from '@/components/ui/switch'
import { useLatestRequest } from '@/hooks/use-latest-request'
import {
  fetchAdminShipments,
  fetchShippingIntegration,
  onServerRecover,
  refreshAdminShipment,
  updateShippingIntegration,
} from '@/lib/api'

const fmtTime = (value: string | null) => value ? value.slice(0, 16) : '-'

export default function ShippingIntegration() {
  const [integration, setIntegration] = useState<ShippingIntegrationConfig | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [cacheSeconds, setCacheSeconds] = useState(String(DEFAULT_TRACKING_CACHE_SECONDS))
  const [shipments, setShipments] = useState<AdminShipment[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testShipmentId, setTestShipmentId] = useState('')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AdminShipment | null>(null)

  const runLatest = useLatestRequest()
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await runLatest(() => Promise.all([
        fetchShippingIntegration(),
        fetchAdminShipments({ page: 1, pageSize: 50 }),
      ]))
      if (!result)
        return
      const [{ integration: current }, shipmentPage] = result
      setIntegration(current)
      setEnabled(current.enabled)
      setCacheSeconds(String(current.cache_seconds))
      setShipments(shipmentPage.shipments)
      setLoading(false)
    }
    catch (error) {
      setLoading(false)
      throw error
    }
  }, [runLatest])

  useEffect(() => {
    load().catch(error => toast.error(error instanceof Error ? error.message : '加载对接配置失败'))
  }, [load])

  useEffect(() => {
    return onServerRecover(() => {
      load().catch(error => toast.error(error instanceof Error ? error.message : '加载对接配置失败'))
    })
  }, [load])

  async function handleSave() {
    const parsedCache = Number(cacheSeconds)
    if (!Number.isInteger(parsedCache) || parsedCache < MIN_TRACKING_CACHE_SECONDS || parsedCache > MAX_TRACKING_CACHE_SECONDS) {
      toast.error(`查询缓存需为 ${MIN_TRACKING_CACHE_SECONDS}~${MAX_TRACKING_CACHE_SECONDS} 秒的整数`)
      return
    }
    setSaving(true)
    try {
      const { integration: current } = await updateShippingIntegration({ enabled, cache_seconds: parsedCache })
      setIntegration(current)
      setEnabled(current.enabled)
      setCacheSeconds(String(current.cache_seconds))
      toast.success(current.enabled ? '快递100对接已启用' : '快递100对接配置已保存')
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '保存对接配置失败')
    }
    finally {
      setSaving(false)
    }
  }

  async function handleTest() {
    if (!testShipmentId) {
      toast.error('请选择要查询的包裹')
      return
    }
    setTesting(true)
    try {
      const result = await refreshAdminShipment(Number(testShipmentId))
      setTestResult(result.shipment)
      if (result.shipment.track_error) {
        toast.error(result.shipment.track_error)
      }
      else {
        toast.success(result.refreshed ? '真实轨迹查询成功' : '仍在缓存期内，已读取最近一次查询结果')
      }
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '轨迹查询失败')
    }
    finally {
      setTesting(false)
    }
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">快递对接系统</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          管理快递100实时轨迹服务；密钥只从服务端环境变量读取，不会保存到数据库或返回浏览器。
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">服务商</CardTitle></CardHeader>
          <CardContent className="flex items-center gap-2">
            <Settings2 className="h-5 w-5 text-muted-foreground" />
            <span className="text-xl font-semibold">快递100</span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">凭证状态</CardTitle></CardHeader>
          <CardContent>
            {loading
              ? <Skeleton className="h-7 w-24" />
              : integration?.credentials_configured
                ? (
                    <Badge className="bg-emerald-600 hover:bg-emerald-600">
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                      已配置
                    </Badge>
                  )
                : (
                    <Badge variant="secondary">
                      <CircleOff className="mr-1 h-3.5 w-3.5" />
                      未配置
                    </Badge>
                  )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">对接状态</CardTitle></CardHeader>
          <CardContent>
            {loading
              ? <Skeleton className="h-7 w-24" />
              : <Badge variant={integration?.enabled ? 'default' : 'outline'}>{integration?.enabled ? '已启用' : '已停用'}</Badge>}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>对接配置</CardTitle>
          <CardDescription>仅保存启禁用和查询缓存，不提供密钥输入框。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>实时查询地址</Label>
              <code className="block overflow-x-auto rounded-md bg-muted p-3 text-xs">
                {integration?.endpoint ?? 'https://poll.kuaidi100.com/poll/query.do'}
              </code>
            </div>
            <div className="space-y-2">
              <Label>环境变量</Label>
              <div className="space-y-1 rounded-md bg-muted p-3 font-mono text-xs">
                <div>KUAIDI100_CUSTOMER</div>
                <div>KUAIDI100_KEY</div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-md border p-4">
            <div>
              <Label htmlFor="kuaidi100-enabled">启用真实轨迹查询</Label>
              <p className="mt-1 text-xs text-muted-foreground">启用前必须在服务端配置完整凭证。</p>
            </div>
            <Switch
              id="kuaidi100-enabled"
              checked={enabled}
              disabled={loading || saving}
              onCheckedChange={setEnabled}
            />
          </div>

          <div className="max-w-sm space-y-2">
            <Label htmlFor="tracking-cache-seconds">单号查询缓存（秒）</Label>
            <Input
              id="tracking-cache-seconds"
              type="number"
              min={MIN_TRACKING_CACHE_SECONDS}
              max={MAX_TRACKING_CACHE_SECONDS}
              step={60}
              value={cacheSeconds}
              disabled={loading || saving}
              onChange={event => setCacheSeconds(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              官方要求同一单号至少间隔 30 分钟查询，因此最低为 1800 秒，最高为 86400 秒。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleSave} disabled={loading || saving}>{saving ? '保存中…' : '保存配置'}</Button>
            <a
              href="https://api.kuaidi100.com/document/5f0ffb5ebc8da837cbd8aefc"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center text-sm text-primary hover:underline"
            >
              官方接口文档
              <ExternalLink className="ml-1 h-3.5 w-3.5" />
            </a>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>真实运单验证</CardTitle>
          <CardDescription>
            选择一个已发货包裹主动查询。顺丰和中通会按官方要求使用订单收货电话；不会在后台自动轮询。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-64 flex-1 space-y-2">
              <Label>测试包裹</Label>
              <Select value={testShipmentId} disabled={loading || testing} onValueChange={setTestShipmentId}>
                <SelectTrigger className="w-full" aria-label="测试包裹">
                  <SelectValue placeholder={shipments.length ? '请选择已录单包裹' : '暂无已录单包裹'} />
                </SelectTrigger>
                <SelectContent>
                  {shipments.map(shipment => (
                    <SelectItem key={shipment.id} value={String(shipment.id)}>
                      {shipment.order_no}
                      {' · '}
                      {shipment.carrier_name}
                      {' · '}
                      {shipment.tracking_no}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              disabled={testing || !integration?.enabled || !integration.credentials_configured || !testShipmentId}
              onClick={handleTest}
            >
              <RefreshCw className={`mr-1 h-4 w-4 ${testing ? 'animate-spin' : ''}`} />
              {testing ? '查询中…' : '查询真实轨迹'}
            </Button>
          </div>
          {!integration?.enabled && !loading && <p className="text-sm text-muted-foreground">保存并启用对接后才可执行真实查询。</p>}

          {testResult && (
            <div className="space-y-3 rounded-md border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium">
                  {testResult.carrier_name}
                  {' · '}
                  {testResult.tracking_no}
                </span>
                <Badge variant="outline">
                  {SHIPMENT_TRACK_STATE_TEXT[testResult.track_state] ?? '暂无状态'}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                最近成功同步：
                {fmtTime(testResult.track_synced_at)}
              </p>
              {testResult.track_error && <p className="text-sm text-destructive">{testResult.track_error}</p>}
              {testResult.tracks && testResult.tracks.length > 0
                ? (
                    <ol className="space-y-3 border-l pl-4">
                      {testResult.tracks.slice(0, 5).map(track => (
                        <li key={track.id} className="relative text-sm">
                          <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-primary" />
                          <div className="text-xs text-muted-foreground">{track.ftime || track.time}</div>
                          <div>{track.context}</div>
                        </li>
                      ))}
                    </ol>
                  )
                : <p className="text-sm text-muted-foreground">当前没有已保存的轨迹节点。</p>}
            </div>
          )}
          <Button variant="link" className="h-auto p-0" asChild>
            <Link to="/shipments">前往快递管理查看全部包裹</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  )
}
