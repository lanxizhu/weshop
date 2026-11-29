import type { Admin } from '@weshop/shared'
import type { PropsWithChildren } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AdminSessionContext } from '@/lib/admin-session'
import { fetchAdminMe } from '@/lib/api'

/** 进入受保护后台后从服务端恢复当前账号，菜单权限不信任本地存储 */
export function AdminSessionProvider({ children }: PropsWithChildren) {
  const [admin, setAdmin] = useState<Admin | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await fetchAdminMe()
      setAdmin(result.admin)
    }
    catch (reason) {
      setAdmin(null)
      setError(reason instanceof Error ? reason.message : '当前账号信息加载失败')
    }
    finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const value = useMemo(() => ({ admin, loading, error, refresh }), [admin, loading, error, refresh])
  return <AdminSessionContext value={value}>{children}</AdminSessionContext>
}
