import { Router } from 'express'
import type { OperationChange } from '@weshop/shared'
import { databaseNow, getDb } from '../db.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { getShippingIntegration } from '../services/shipping-integration.js'
import { hasKuaidi100Credentials } from '../services/kuaidi100.js'
import { validateShippingIntegration } from '../validate.js'

// 鉴权由 app.ts 挂载点的 requireAdmin 统一处理
export const adminShippingIntegrationRouter = Router()

adminShippingIntegrationRouter.get('/', async (_req, res) => {
  res.json({ integration: await getShippingIntegration() })
})

/** 保存非敏感配置；启用前必须已由环境变量提供完整凭证 */
adminShippingIntegrationRouter.put(
  '/',
  auditRoute('shipping_integration', 'update', { type: 'shipping_integration' }),
  async (req, res) => {
    const result = validateShippingIntegration(req.body)
    if (result.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: result.errors })
    }
    const { enabled, cache_seconds } = result.value
    if (enabled && !hasKuaidi100Credentials()) {
      setOperationError('invalid_state')
      return res.status(400).json({ errors: ['请先在服务端配置 KUAIDI100_CUSTOMER 和 KUAIDI100_KEY'] })
    }

    const integration = await inOperationTransaction(async () => {
      const before = await getShippingIntegration()
      const now = databaseNow()
      await getDb().shippingIntegration.upsert({
        where: { provider: 'kuaidi100' },
        create: { provider: 'kuaidi100', enabled, cache_seconds, created_at: now, updated_at: now },
        update: { enabled, cache_seconds, updated_at: now },
      })
      const after = await getShippingIntegration()
      const changes: OperationChange[] = []
      if (before.enabled !== after.enabled) {
        changes.push({ field: 'enabled', before: before.enabled, after: after.enabled })
      }
      if (before.cache_seconds !== after.cache_seconds) {
        changes.push({ field: 'cache_seconds', before: before.cache_seconds, after: after.cache_seconds })
      }
      await recordOperation({
        result: 'success',
        target: { type: 'shipping_integration', id: after.provider, name: after.provider_name },
        changes,
        metadata: { noop: changes.length === 0 },
      })
      return after
    })
    res.json({ integration })
  },
)
