import type { Admin } from '@weshop/shared'
import { createContext, use } from 'react'

export interface AdminSessionContextValue {
  admin: Admin | null
  loading: boolean
  error: string
  refresh: () => Promise<void>
}

export const AdminSessionContext = createContext<AdminSessionContextValue | null>(null)

export function useAdminSession(): AdminSessionContextValue {
  const context = use(AdminSessionContext)
  if (!context)
    throw new Error('useAdminSession 必须在 AdminSessionProvider 内使用')
  return context
}
