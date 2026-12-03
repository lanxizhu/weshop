import express from 'express'
import { requireAdmin, requireSuperAdmin } from './auth.js'
import { TRUST_PROXY } from './config.js'
import { errorHandler, httpLogger } from './logger.js'
import { operationRequestContext } from './operation-context.js'
import { loginRateLimit, orderCreateRateLimit, uploadRateLimit } from './rate-limit.js'
import { addressesRouter } from './routes/addresses.js'
import { adminAuthRouter } from './routes/admin-auth.js'
import { adminOrdersRouter } from './routes/admin-orders.js'
import { adminShipmentsRouter } from './routes/admin-shipments.js'
import { adminShippingIntegrationRouter } from './routes/admin-shipping-integration.js'
import { adminUploadsRouter } from './routes/admin-uploads.js'
import { adminUsersRouter } from './routes/admin-users.js'
import { authRouter } from './routes/auth.js'
import { cartRouter } from './routes/cart.js'
import { categoriesRouter } from './routes/categories.js'
import { healthyRouter } from './routes/healthy.js'
import { ordersRouter } from './routes/orders.js'
import { operationLogsRouter } from './routes/operation-logs.js'
import { productsRouter, statsHandler } from './routes/products.js'
import { settingsRouter } from './routes/settings.js'
import { statsRouter } from './routes/stats.js'
import { uploadsContentRouter, uploadsRouter } from './routes/uploads.js'
import { usersRouter } from './routes/users.js'

export function createApp() {
  const app = express()

  app.set('trust proxy', TRUST_PROXY)
  app.use(operationRequestContext)
  app.use(httpLogger)
  app.use(express.json())
  app.use('/uploads', uploadsContentRouter)

  // 只限制高风险写操作；订单列表、详情与图片读取不计数
  app.post(['/api/auth/login', '/api/admin/auth/login'], loginRateLimit)
  app.post('/api/orders', orderCreateRateLimit)
  app.post('/api/uploads/:type', uploadRateLimit)

  app.use('/api/products', productsRouter)
  app.get('/api/stats', requireAdmin, statsHandler)
  app.use('/api/categories', categoriesRouter)
  app.use('/api/settings', settingsRouter)
  app.use('/api/uploads', uploadsRouter)
  app.use('/api/healthy', healthyRouter)
  app.use('/api/auth', authRouter)
  app.use('/api/addresses', addressesRouter)
  app.use('/api/users', requireAdmin, usersRouter)
  app.use('/api/cart', cartRouter)
  app.use('/api/orders', ordersRouter)
  app.use('/api/admin/auth', adminAuthRouter)
  app.use('/api/admin/users', requireAdmin, adminUsersRouter)
  app.use('/api/admin/operation-logs', requireAdmin, requireSuperAdmin, operationLogsRouter)
  app.use('/api/admin/orders', requireAdmin, adminOrdersRouter)
  app.use('/api/admin/shipments', requireAdmin, adminShipmentsRouter)
  app.use('/api/admin/shipping-integration', requireAdmin, adminShippingIntegrationRouter)
  app.use('/api/admin/stats', requireAdmin, statsRouter)
  app.use('/api/admin/uploads', requireAdmin, adminUploadsRouter)

  app.use((_req, res) => {
    res.status(404).json({ errors: ['接口不存在'] })
  })
  app.use(errorHandler)

  return app
}
