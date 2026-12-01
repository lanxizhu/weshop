import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

// 自包含 API 冒烟运行器：使用已有 MySQL / MinIO 创建独立临时数据库和桶，结束后删除，不触碰业务数据。
const repoRoot = path.resolve(import.meta.dirname, '..')
const apiRequire = createRequire(path.join(repoRoot, 'apps/api/package.json'))
const PORT = 7821
const BASE = `http://localhost:${PORT}`
const HEALTH_TIMEOUT_MS = 30_000
const testDatabase = `weshop_test_${process.pid}_${Date.now()}`
const testBucketPrefix = `weshop-test-${process.pid}-${Date.now()}`
const { createConnection } = apiRequire('mysql2/promise')
const { Client: MinioClient } = apiRequire('minio')
const mysqlAdmin = await createConnection({
  host: process.env.API_MYSQL_HOST ?? '127.0.0.1',
  port: Number(process.env.API_MYSQL_PORT ?? 3306),
  user: process.env.API_MYSQL_USER ?? 'weshop',
  password: process.env.API_MYSQL_PASSWORD ?? '',
})
await mysqlAdmin.query(`CREATE DATABASE \`${testDatabase}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)

const apiEnv = {
  ...process.env,
  NODE_ENV: 'test',
  API_PORT: String(PORT),
  API_MYSQL_DATABASE: testDatabase,
  API_MINIO_ENDPOINT: process.env.API_MINIO_ENDPOINT ?? '127.0.0.1',
  API_MINIO_PORT: process.env.API_MINIO_PORT ?? '9000',
  API_MINIO_USE_SSL: process.env.API_MINIO_USE_SSL ?? 'false',
  API_MINIO_ACCESS_KEY: process.env.API_MINIO_ACCESS_KEY ?? process.env.MINIO_ROOT_USER ?? '',
  API_MINIO_SECRET_KEY: process.env.API_MINIO_SECRET_KEY ?? process.env.MINIO_ROOT_PASSWORD ?? '',
  API_MINIO_BUCKET_PREFIX: testBucketPrefix,
  // 冒烟保留即时清理断言；生产默认 24 小时宽限期由独立单测覆盖
  API_UPLOAD_ORPHAN_MIN_AGE_SECONDS: '0',
  API_ORDER_TIMEOUT_SECONDS: '2',
  API_ORDER_SWEEP_INTERVAL_SECONDS: '1',
  // 对接配置回归固定使用无凭证状态，绝不误调真实快递100账号
  KUAIDI100_CUSTOMER: '',
  KUAIDI100_KEY: '',
}

const migrated = spawnSync(process.execPath, [apiRequire.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
  cwd: path.join(repoRoot, 'apps/api'),
  env: apiEnv,
  encoding: 'utf8',
})
if (migrated.error || migrated.status !== 0) {
  await mysqlAdmin.query(`DROP DATABASE IF EXISTS \`${testDatabase}\``)
  await mysqlAdmin.end()
  throw new Error(`Prisma 迁移执行失败：${migrated.error?.message ?? ''}\n${migrated.stdout ?? ''}${migrated.stderr ?? ''}`)
}

// 直接启动实际 Node/tsx 进程，清理时不会留下 pnpm 孙进程占用下一次测试端口
const api = spawn(process.execPath, [apiRequire.resolve('tsx/cli'), 'src/index.ts'], {
  cwd: path.join(repoRoot, 'apps/api'),
  env: apiEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
})

// API 日志先攒着，只在失败/超时的时候打印，避免刷掉冒烟结果
let apiLog = ''
const appendLog = (chunk) => {
  apiLog += chunk
  if (apiLog.length > 50_000) apiLog = apiLog.slice(-50_000)
}
api.stdout.on('data', appendLog)
api.stderr.on('data', appendLog)

/** 轮询健康检查直到 200；API 提前退出或超时都会抛错 */
async function waitHealthy() {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (api.exitCode !== null) throw new Error(`API 进程提前退出（exit code ${api.exitCode}）`)
    try {
      const response = await fetch(`${BASE}/api/healthy`)
      // 校验响应体，避免把端口上无关的 HTTP 服务误判为 API 就绪
      if (response.status === 200 && (await response.json()).ok === true) return
    }
    catch {
      // 连接被拒绝：服务还没起来，继续等
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`等待 ${BASE}/api/healthy 就绪超时（${HEALTH_TIMEOUT_MS / 1000}s）`)
}

/** 跑冒烟脚本，resolve 它的 exit code */
function runSmoke() {
  return new Promise((resolve) => {
    const smoke = spawn('node', [path.join(repoRoot, 'scripts/smoke-api-ts.mjs')], {
      cwd: repoRoot,
      env: { ...process.env, SMOKE_BASE: BASE, SMOKE_ORDER_TIMEOUT: '1' },
      stdio: 'inherit',
    })
    smoke.on('exit', (code) => resolve(code ?? 1))
  })
}

async function cleanupMinioBuckets() {
  if (!apiEnv.API_MINIO_ACCESS_KEY || !apiEnv.API_MINIO_SECRET_KEY) return
  const minio = new MinioClient({
    endPoint: apiEnv.API_MINIO_ENDPOINT,
    port: Number(apiEnv.API_MINIO_PORT),
    useSSL: apiEnv.API_MINIO_USE_SSL === 'true',
    accessKey: apiEnv.API_MINIO_ACCESS_KEY,
    secretKey: apiEnv.API_MINIO_SECRET_KEY,
  })
  for (const suffix of ['avatars', 'products', 'settings']) {
    const bucket = `${testBucketPrefix}-${suffix}`
    if (!await minio.bucketExists(bucket)) continue
    const names = []
    const stream = minio.listObjectsV2(bucket, '', true)
    await new Promise((resolve, reject) => {
      stream.on('data', entry => { if (entry.name) names.push(entry.name) })
      stream.on('end', resolve)
      stream.on('error', reject)
    })
    if (names.length) await minio.removeObjects(bucket, names)
    await minio.removeBucket(bucket)
  }
}

let cleanedUp = false
/** 停止 API，并删除 MinIO 临时桶与 MySQL 临时数据库；幂等 */
async function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  if (api.exitCode === null && !api.killed) {
    api.kill('SIGTERM')
    const exited = await Promise.race([
      new Promise((resolve) => api.once('exit', () => resolve(true))),
      new Promise((resolve) => setTimeout(() => resolve(false), 3000)),
    ])
    if (!exited) api.kill('SIGKILL')
  }
  const cleanupErrors = []
  try {
    await mysqlAdmin.query(`DROP DATABASE IF EXISTS \`${testDatabase}\``)
  }
  catch (error) {
    cleanupErrors.push(`MySQL 临时数据库清理失败：${error.message}`)
  }
  try {
    await mysqlAdmin.end()
  }
  catch (error) {
    cleanupErrors.push(`MySQL 连接关闭失败：${error.message}`)
  }
  try {
    await cleanupMinioBuckets()
  }
  catch (error) {
    cleanupErrors.push(`MinIO 临时桶清理失败：${error.message}`)
  }
  if (cleanupErrors.length) throw new Error(cleanupErrors.join('；'))
}

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(signal, () => {
    cleanup().finally(() => process.exit(code))
  })
}

async function verifyStockAdjustRollback() {
  const login = await fetch(`${BASE}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
  const { token } = await login.json()
  const adminAuth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const created = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({
      name: '库存回滚测试', category: '测试', price: 1, stock: 5, description: '', status: 'on', images: [],
      skus: [{ name: '默认规格', price: 1, stock: 5 }],
    }),
  })
  const { product } = await created.json()
  if (created.status !== 201) throw new Error(`库存回滚测试商品创建失败：${created.status}`)

  await mysqlAdmin.query(`USE \`${testDatabase}\``)
  const [timestampRows] = await mysqlAdmin.query(
    `SELECT DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at FROM products WHERE id=?`,
    [product.id],
  )
  const createdAt = timestampRows[0]?.created_at
  // 把 MySQL DATETIME 字面量按本地时间解析；Prisma 若写入 UTC，会始终差出当前时区偏移
  const localCreatedTimestamp = createdAt
    ? new Date(`${createdAt.slice(0, 10)}T${createdAt.slice(11, 19)}`).getTime()
    : Number.NaN
  if (Math.abs(Date.now() - localCreatedTimestamp) > 10_000) {
    throw new Error(`Prisma 创建时间未使用数据库本地时间：${createdAt}`)
  }
  console.log('[test-api] Prisma 创建记录使用数据库本地时间')
  await mysqlAdmin.query(`CREATE TRIGGER fail_adjust_stock_log BEFORE INSERT ON stock_logs
    FOR EACH ROW
    BEGIN
      IF NEW.reason = 'adjust' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'forced stock log failure';
      END IF;
    END`)

  const adjusted = await fetch(`${BASE}/api/products/${product.id}/stock`, {
    method: 'PATCH', headers: adminAuth, body: JSON.stringify({ delta: 1 }),
  })
  const current = await (await fetch(`${BASE}/api/products/${product.id}`, { headers: adminAuth })).json()
  const { logs } = await (await fetch(`${BASE}/api/products/${product.id}/stock-logs`, { headers: adminAuth })).json()
  if (adjusted.status !== 500 || current.product.stock !== 5 || current.product.skus[0].stock !== 5 ||
    logs.some((log) => log.reason === 'adjust')) {
    throw new Error(`库存流水失败后未整体回滚：${JSON.stringify({ status: adjusted.status, product: current.product, logs })}`)
  }
  console.log('[test-api] MySQL 库存流水写入失败时库存与派生字段整体回滚')
}

async function verifyLegacyUploadMigration() {
  const legacyDir = mkdtempSync(path.join(tmpdir(), 'weshop-legacy-uploads-'))
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  const names = {
    avatar: 'legacy_Migration_Avatar.PNG',
    product: 'legacy-migration-product.png',
    settings: 'nested/legacy migration.png',
  }
  mkdirSync(path.join(legacyDir, 'nested'))
  for (const name of Object.values(names)) writeFileSync(path.join(legacyDir, name), png)
  const legacyUrl = name => `/uploads/${name}`
  const migratedUrl = (type, name) => `/uploads/${type}/${name}`
  const openid = `migration_${process.pid}_${Date.now()}`

  const runMigration = () => spawnSync(process.execPath, [apiRequire.resolve('tsx/cli'), 'scripts/migrate-uploads-to-minio.ts'], {
    cwd: path.join(repoRoot, 'apps/api'),
    env: { ...apiEnv, API_LEGACY_UPLOAD_DIR: legacyDir },
    encoding: 'utf8',
  })

  try {
    await mysqlAdmin.query(`USE \`${testDatabase}\``)
    await mysqlAdmin.query('INSERT INTO users (openid, nick_name, avatar_url) VALUES (?, ?, ?)', [
      openid, '迁移测试用户', legacyUrl(names.avatar),
    ])
    await mysqlAdmin.query(
      'INSERT INTO system_settings (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value`=VALUES(`value`)',
      ['site_logo_url', '/uploads/nested/legacy%20migration.png?v=1'],
    )
    const [orderItems] = await mysqlAdmin.query('SELECT id FROM order_items ORDER BY id LIMIT 1')
    if (!orderItems[0]) throw new Error('迁移回归缺少订单明细夹具')
    await mysqlAdmin.query('UPDATE order_items SET product_image=? WHERE id=?', [legacyUrl(names.product), orderItems[0].id])

    const login = await fetch(`${BASE}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    })
    const { token } = await login.json()
    const created = await fetch(`${BASE}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: '旧图片迁移测试', category: '测试', price: 1, stock: 1, description: '', status: 'on',
        images: [legacyUrl(names.product)],
        skus: [{ name: '默认规格', price: 1, stock: 1, image: legacyUrl(names.product) }],
      }),
    })
    const createdBody = await created.json()
    if (created.status !== 201) throw new Error(`迁移商品夹具创建失败：${JSON.stringify(createdBody)}`)

    const invalidOpenid = `${openid}_invalid`
    await mysqlAdmin.query('INSERT INTO users (openid, nick_name, avatar_url) VALUES (?, ?, ?)', [
      invalidOpenid, '不完整迁移测试用户', '/uploads/missing.svg',
    ])
    const rejected = runMigration()
    const [untouchedImages] = await mysqlAdmin.query('SELECT url FROM product_images WHERE product_id=?', [createdBody.product.id])
    if (rejected.status === 0 || untouchedImages[0]?.url !== legacyUrl(names.product)) {
      throw new Error('源文件预检失败时不得复制或更新部分数据库引用')
    }
    await mysqlAdmin.query('DELETE FROM users WHERE openid=?', [invalidOpenid])

    const migrated = runMigration()
    if (migrated.error || migrated.status !== 0) {
      throw new Error(`旧图片迁移失败：${migrated.error?.message ?? ''}\n${migrated.stdout ?? ''}${migrated.stderr ?? ''}`)
    }

    const [userRows] = await mysqlAdmin.query('SELECT avatar_url FROM users WHERE openid=?', [openid])
    const [settingRows] = await mysqlAdmin.query("SELECT `value` FROM system_settings WHERE `key`='site_logo_url'")
    const [imageRows] = await mysqlAdmin.query('SELECT url FROM product_images WHERE product_id=?', [createdBody.product.id])
    const [skuRows] = await mysqlAdmin.query('SELECT image FROM product_skus WHERE product_id=?', [createdBody.product.id])
    const [snapshotRows] = await mysqlAdmin.query('SELECT product_image FROM order_items WHERE id=?', [orderItems[0].id])
    const expected = {
      avatar: userRows[0]?.avatar_url,
      product: migratedUrl('product', names.product),
      settings: settingRows[0]?.value,
    }
    if (!/^\/uploads\/avatar\/[a-f0-9]{64}\.png$/.test(expected.avatar ?? '') ||
      !/^\/uploads\/settings\/[a-f0-9]{64}\.png$/.test(expected.settings ?? '') ||
      imageRows[0]?.url !== expected.product || skuRows[0]?.image !== expected.product ||
      snapshotRows[0]?.product_image !== expected.product) {
      throw new Error('迁移后数据库 URL 未按业务类型更新')
    }
    for (const url of Object.values(expected)) {
      const response = await fetch(`${BASE}${url}`)
      if (response.status !== 200 || (await response.arrayBuffer()).byteLength !== png.length) {
        throw new Error(`迁移后的 MinIO 图片不可读：${url}`)
      }
    }
    if (!Object.values(names).every(name => existsSync(path.join(legacyDir, name)))) {
      throw new Error('迁移脚本不应自动删除旧源文件')
    }

    const repeated = runMigration()
    if (repeated.error || repeated.status !== 0 || !repeated.stdout.includes('更新 0 条引用')) {
      throw new Error(`迁移脚本重复执行不幂等：${repeated.stdout ?? ''}${repeated.stderr ?? ''}`)
    }
    console.log('[test-api] 规范与子目录/编码/查询串旧 URL 均迁移，预检不产生部分更新，复跑幂等')
  }
  finally {
    rmSync(legacyDir, { recursive: true, force: true })
  }
}

let exitCode = 1
try {
  await waitHealthy()
  console.log(`[test-api] API 已就绪：${BASE}（MySQL 临时数据库 ${testDatabase}）`)

  const emptyResponse = await fetch(`${BASE}/api/products`)
  const emptyBody = await emptyResponse.json()
  if (emptyResponse.status !== 200 || emptyBody.total !== 0 || emptyBody.products.length !== 0) {
    throw new Error('空库启动后商品列表不为空，演示数据仍在自动写入')
  }
  console.log('[test-api] 空库启动未自动写入演示数据')

  const adminLogin = await fetch(`${BASE}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
  const { token } = await adminLogin.json()
  const adminAuth = { Authorization: `Bearer ${token}` }
  const productStats = await (await fetch(`${BASE}/api/stats`, { headers: adminAuth })).json()
  const dashboard = await (await fetch(`${BASE}/api/admin/stats/dashboard`, { headers: adminAuth })).json()
  const productFields = ['total', 'onShelf', 'offShelf', 'totalValue', 'lowStock']
  const dashboardFields = ['totalOrders', 'totalRevenue', 'pendingShipment', 'todayOrders', 'todayRevenue', 'totalUsers']
  if (!productFields.every((key) => productStats[key] === 0) || !dashboardFields.every((key) => dashboard.overview[key] === 0)) {
    throw new Error(`空库统计未全部返回 0：${JSON.stringify({ productStats, overview: dashboard.overview })}`)
  }
  console.log('[test-api] 空库商品与仪表盘统计全部返回 0')

  const seeded = spawnSync('pnpm', ['seed'], { cwd: repoRoot, env: apiEnv, encoding: 'utf8' })
  if (seeded.error || seeded.status !== 0) {
    throw new Error(`pnpm seed 执行失败：${seeded.error?.message ?? ''}\n${seeded.stdout ?? ''}${seeded.stderr ?? ''}`)
  }
  console.log('[test-api] 演示数据已写入 MySQL')
  exitCode = await runSmoke()
  if (exitCode === 0) {
    await verifyStockAdjustRollback()
    await verifyLegacyUploadMigration()
  }
}
catch (error) {
  exitCode = 1
  console.error(`[test-api] ${error.message}`)
  if (apiLog) console.error(`[test-api] ----- API 输出（末尾 50KB 内）-----\n${apiLog}`)
}

await cleanup()
process.exit(exitCode)
