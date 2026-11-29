import { Router } from 'express'
import { databaseNow, getDb } from '../db.js'
import { getShippingIntegration } from '../services/shipping-integration.js'
import { hasKuaidi100Credentials } from '../services/kuaidi100.js'
import { validateShippingIntegration } from '../validate.js'

// 鉴权由 app.ts 挂载点的 requireAdmin 统一处理
export const adminShippingIntegrationRouter = Router()

adminShippingIntegrationRouter.get('/', async (_req, res) => {
  res.json({ integration: await getShippingIntegration() })
})

/** 保存非敏感配置；启用前必须已由环境变量提供完整凭证 */
adminShippingIntegrationRouter.put('/', async (req, res) => {
  const result = validateShippingIntegration(req.body)
  if (result.errors) return res.status(400).json({ errors: result.errors })
  const { enabled, cache_seconds } = result.value
  if (enabled && !hasKuaidi100Credentials()) {
    return res.status(400).json({ errors: ['请先在服务端配置 KUAIDI100_CUSTOMER 和 KUAIDI100_KEY'] })
  }
  const now = databaseNow()
  await getDb().shippingIntegration.upsert({
    where: { provider: 'kuaidi100' },
    create: { provider: 'kuaidi100', enabled, cache_seconds, created_at: now, updated_at: now },
    update: { enabled, cache_seconds, updated_at: now },
  })
  res.json({ integration: await getShippingIntegration() })
})
