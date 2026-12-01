import type { Admin } from '@weshop/shared'
import type { PropsWithChildren } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AdminSessionContext } from '@/lib/admin-session'
import { fetchAdminMe } from '@/lib/api'

/** 进入受保护后台后从服务端恢复当前账号，菜单权限不信任本地存储 */
export function AdminSessionProvider({ children }: PropsWithChildren) {
  const [admin, setAdmin] = useState<Admin | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const hasLoadedRef = useRef(false)

  const refresh = useCallback(async () => {
    // 仅首次恢复登录态时切换整页加载；资料保存后的后台刷新必须保留当前页面
    const showInitialLoading = !hasLoadedRef.current
    if (showInitialLoading)
      setLoading(true)
    setError('')
    try {
      const result = await fetchAdminMe()
      hasLoadedRef.current = true
      setAdmin(result.admin)
    }
    catch (reason) {
      // 后台刷新失败不抹掉已显示身份，避免页面与菜单突然闪烁或误判为无权限
      if (showInitialLoading)
        setAdmin(null)
      setError(reason instanceof Error ? reason.message : '当前账号信息加载失败')
    }
    finally {
      if (showInitialLoading)
        setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const value = useMemo(() => ({ admin, loading, error, refresh }), [admin, loading, error, refresh])
  return <AdminSessionContext value={value}>{children}</AdminSessionContext>
}
