import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const BASE = process.env.SMOKE_BASE || 'http://localhost:7101'
const DATA_DIR = path.join(tmpdir(), 'weshop-api-smoke')

// 每轮冒烟使用独立 IP，避免限流窗口内重复执行互相影响；单项限流用例会覆盖为自己的测试 IP
const realFetch = globalThis.fetch
const smokeIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`
globalThis.fetch = (input, init) => {
  const headers = new Headers(init?.headers)
  if (!headers.has('X-Forwarded-For')) headers.set('X-Forwarded-For', smokeIp)
  return realFetch(input, { ...init, headers })
}

mkdirSync(DATA_DIR, { recursive: true })
writeFileSync(path.join(DATA_DIR, 'empty.txt'), '')

// 1x1 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)
const pngPath = path.join(DATA_DIR, 't.png')
writeFileSync(pngPath, PNG)

let passed = 0
let total = 0
function check(name, cond, extra = '') {
  total++
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`)
  if (cond) passed++
}

const j = (r) => r.json()

// 跨段落共享：订单 CSV、公开商品过滤与订单快照图片回归使用的数据
let completedOrderNo = ''
let completedTrackingNo = ''
let offProductId = 0
let snapshotUrl = ''
let originalSettings
let originalDefaults

// 健康检查
{
  const r = await fetch(`${BASE}/api/healthy`)
  const b = await j(r)
  check('GET /api/healthy 200 + ok', r.status === 200 && b.ok === true)
}

// 管理端登录与鉴权（初始账号见 apps/api/src/config.ts，默认 admin/admin123）
let adminAuth
{
  const bad = await fetch(`${BASE}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
  })
  check('POST /admin/auth/login 错误密码 401', bad.status === 401)

  const login = await fetch(`${BASE}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
  const lb = await j(login)
  check('POST /admin/auth/login 200 + token', login.status === 200 && typeof lb.token === 'string' && lb.admin?.username === 'admin')
  adminAuth = { 'Content-Type': 'application/json', Authorization: `Bearer ${lb.token}` }

  const noTokenMe = await fetch(`${BASE}/api/admin/auth/me`)
  check('GET /admin/auth/me 无 token 401', noTokenMe.status === 401)

  const me = await fetch(`${BASE}/api/admin/auth/me`, { headers: adminAuth })
  check('GET /admin/auth/me 200', me.status === 200 && (await j(me)).admin?.username === 'admin')

  const noTokenOrders = await fetch(`${BASE}/api/admin/orders`)
  check('GET /admin/orders 无 token 401', noTokenOrders.status === 401)

  const noTokenShipments = await fetch(`${BASE}/api/admin/shipments`)
  check('GET /admin/shipments 无 token 401', noTokenShipments.status === 401)

  const noTokenIntegration = await fetch(`${BASE}/api/admin/shipping-integration`)
  check('GET /admin/shipping-integration 无 token 401', noTokenIntegration.status === 401)

  const noTokenUsers = await fetch(`${BASE}/api/users`)
  check('GET /users 无 token 401', noTokenUsers.status === 401)

  const noTokenStats = await fetch(`${BASE}/api/stats`)
  check('GET /stats 无 token 401', noTokenStats.status === 401)

  const noTokenCreate = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'x', price: 1, stock: 1 }),
  })
  check('POST /products 无 token 401', noTokenCreate.status === 401)

  const fd = new FormData()
  fd.append('file', new Blob([PNG], { type: 'image/png' }), 't.png')
  const noTokenUpload = await fetch(`${BASE}/api/uploads/product`, { method: 'POST', body: fd })
  check('POST /uploads/product 无 token 401', noTokenUpload.status === 401)
}

// 鉴权绕过回归：Express 5 路由忽略尾部斜杠且大小写不敏感，export.csv / stock-logs 的变形路径也必须 401
{
  const bypassPaths = [
    '/api/products/export.csv',
    '/api/products/export.csv/',
    '/api/products/EXPORT.CSV',
    '/api/products/1/stock-logs',
    '/api/products/1/stock-logs/',
    '/api/products/1/STOCK-LOGS',
  ]
  for (const p of bypassPaths) {
    const r = await fetch(`${BASE}${p}`)
    check(`GET ${p} 无 token 401（鉴权绕过回归）`, r.status === 401)
  }

  const csvOk = await fetch(`${BASE}/api/products/export.csv`, { headers: adminAuth })
  check('GET /api/products/export.csv 带 admin token 200', csvOk.status === 200)

  // 取一个真实存在的商品 id，避免开发库中 id=1 被删导致误判
  const first = (await j(await fetch(`${BASE}/api/products?pageSize=1`))).products[0]
  const logsOk = await fetch(`${BASE}/api/products/${first.id}/stock-logs`, { headers: adminAuth })
  check('GET /api/products/:id/stock-logs 带 admin token 200', logsOk.status === 200)
}

// 管理员改密与令牌吊销（默认打开发库，结尾必须改回 admin123 恢复初始态）
{
  const noToken = await fetch(`${BASE}/api/admin/auth/password`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ oldPassword: 'admin123', newPassword: 'Test@2026weshop' }),
  })
  check('PUT /admin/auth/password 无 token 401', noToken.status === 401)

  const wrongOld = await fetch(`${BASE}/api/admin/auth/password`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ oldPassword: 'wrong-old-password', newPassword: 'Test@2026weshop' }),
  })
  check('PUT /admin/auth/password 旧密码错误 400', wrongOld.status === 400 || wrongOld.status === 401)

  const weak = await fetch(`${BASE}/api/admin/auth/password`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ oldPassword: 'admin123', newPassword: 'short' }),
  })
  check('PUT /admin/auth/password 弱密码 400', weak.status === 400)

  const change = await fetch(`${BASE}/api/admin/auth/password`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ oldPassword: 'admin123', newPassword: 'Test@2026weshop' }),
  })
  const chb = await j(change)
  check('PUT /admin/auth/password 改密 200 + 返回新 token', change.status === 200 && typeof chb.token === 'string')

  const oldTokenMe = await fetch(`${BASE}/api/admin/auth/me`, { headers: adminAuth })
  check('改密后旧 token 调 /admin/auth/me 401（令牌已吊销）', oldTokenMe.status === 401)

  const newLogin = await fetch(`${BASE}/api/admin/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Test@2026weshop' }),
  })
  check('新密码登录 200', newLogin.status === 200 && typeof (await j(newLogin)).token === 'string')

  // 改回 admin123，恢复环境初始态，避免污染开发库
  const revert = await fetch(`${BASE}/api/admin/auth/password`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chb.token}` },
    body: JSON.stringify({ oldPassword: 'Test@2026weshop', newPassword: 'admin123' }),
  })
  check('改回 admin123 200（恢复初始态）', revert.status === 200)

  const relogin = await fetch(`${BASE}/api/admin/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
  const rlb = await j(relogin)
  check('恢复后 admin123 登录 200', relogin.status === 200 && typeof rlb.token === 'string')

  // 两轮改密使最早登录拿到的 adminAuth 令牌已吊销，后续段落统一换用恢复后的新令牌
  adminAuth = { 'Content-Type': 'application/json', Authorization: `Bearer ${rlb.token}` }
}

// 后台用户管理（仅主管理员；独立用户名与登录 IP，结束后清理，不污染开发库）
{
  const suffix = Date.now().toString(36)
  const username = `smoke_${suffix}`
  const initialPassword = 'Operator123'
  const nextPassword = 'Operator456'
  const loginHeaders = { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.241' }
  let currentUsername = username
  const accountLogin = (password, loginName = currentUsername) => fetch(`${BASE}/api/admin/auth/login`, {
    method: 'POST', headers: loginHeaders, body: JSON.stringify({ username: loginName, password }),
  })
  let managedAdminId = 0
  try {
    const noToken = await fetch(`${BASE}/api/admin/users`)
    check('GET /admin/users 无 token 401', noToken.status === 401)

    const initialList = await fetch(`${BASE}/api/admin/users`, { headers: adminAuth })
    const initialBody = await j(initialList)
    const primaryAdmin = initialBody.admins?.find((admin) => admin.is_super_admin)
    check(
      'GET /admin/users 主账号 200 且不泄露认证字段',
      initialList.status === 200 && primaryAdmin?.username === 'admin' &&
        initialBody.admins.every((admin) => !('password_hash' in admin) && !('token_version' in admin))
    )

    const weak = await fetch(`${BASE}/api/admin/users`, {
      method: 'POST', headers: adminAuth, body: JSON.stringify({ username, password: 'short' }),
    })
    check('POST /admin/users 弱密码 400', weak.status === 400)

    const created = await fetch(`${BASE}/api/admin/users`, {
      method: 'POST', headers: adminAuth, body: JSON.stringify({ username, password: initialPassword }),
    })
    const createdBody = await j(created)
    managedAdminId = createdBody.admin?.id ?? 0
    check(
      'POST /admin/users 创建普通后台账号 201',
      created.status === 201 && managedAdminId > 0 && createdBody.admin?.status === 'normal' &&
        createdBody.admin?.is_super_admin === false && !('password_hash' in createdBody.admin)
    )

    const duplicate = await fetch(`${BASE}/api/admin/users`, {
      method: 'POST', headers: adminAuth, body: JSON.stringify({ username, password: initialPassword }),
    })
    check('POST /admin/users 重复用户名 409', duplicate.status === 409)

    const login = await accountLogin(initialPassword)
    const loginBody = await j(login)
    const accountAuth = { 'Content-Type': 'application/json', Authorization: `Bearer ${loginBody.token}` }
    check('普通后台账号可登录且无主账号权限', login.status === 200 && loginBody.admin?.is_super_admin === false)

    const forbiddenList = await fetch(`${BASE}/api/admin/users`, { headers: accountAuth })
    check('普通后台账号读取后台用户列表 403', forbiddenList.status === 403)
    const forbiddenCreate = await fetch(`${BASE}/api/admin/users`, {
      method: 'POST', headers: accountAuth,
      body: JSON.stringify({ username: `other_${suffix}`, password: initialPassword }),
    })
    check('普通后台账号新增后台用户 403', forbiddenCreate.status === 403)
    const normalAdminOrders = await fetch(`${BASE}/api/admin/orders`, { headers: accountAuth })
    check('普通后台账号仍可访问其他管理接口', normalAdminOrders.status === 200)

    const avatarForm = new FormData()
    avatarForm.append('file', new Blob([PNG], { type: 'image/png' }), 'admin-avatar.png')
    const avatarUpload = await fetch(`${BASE}/api/uploads/avatar`, {
      method: 'POST', headers: { Authorization: adminAuth.Authorization }, body: avatarForm,
    })
    const adminAvatarUrl = (await j(avatarUpload)).url
    const renamedUsername = `${username}_new`
    const profileUpdated = await fetch(`${BASE}/api/admin/users/${managedAdminId}/profile`, {
      method: 'PUT', headers: adminAuth,
      body: JSON.stringify({ username: renamedUsername, nick_name: '运营小助手', avatar_url: adminAvatarUrl }),
    })
    const profileBody = await j(profileUpdated)
    check(
      'PUT /admin/users/:id/profile 修改登录名、昵称和头像',
      profileUpdated.status === 200 && profileBody.admin?.username === renamedUsername &&
        profileBody.admin?.nick_name === '运营小助手' && profileBody.admin?.avatar_url === adminAvatarUrl
    )
    const oldNameLogin = await accountLogin(initialPassword, username)
    check('管理员登录名修改后旧名称登录 401', oldNameLogin.status === 401)
    currentUsername = renamedUsername
    const renamedLogin = await accountLogin(initialPassword)
    check('管理员登录名修改后新名称登录 200', renamedLogin.status === 200)
    const profileTokenMe = await fetch(`${BASE}/api/admin/auth/me`, { headers: accountAuth })
    check('管理员资料修改不吊销有效会话', profileTokenMe.status === 200)
    const adminAvatarCleanup = await fetch(`${BASE}/api/admin/uploads/cleanup`, { method: 'POST', headers: adminAuth })
    const adminAvatarResponse = await fetch(`${BASE}${adminAvatarUrl}`)
    check('孤儿图片清理保留管理员头像引用', adminAvatarCleanup.status === 200 && adminAvatarResponse.status === 200)

    const renamePrimary = await fetch(`${BASE}/api/admin/users/${primaryAdmin?.id}/profile`, {
      method: 'PUT', headers: adminAuth,
      body: JSON.stringify({ username: `root_${suffix}`, nick_name: primaryAdmin.nick_name, avatar_url: primaryAdmin.avatar_url }),
    })
    check('主管理员登录名不可修改', renamePrimary.status === 400)

    const disablePrimary = await fetch(`${BASE}/api/admin/users/${primaryAdmin?.id}/status`, {
      method: 'PATCH', headers: adminAuth, body: JSON.stringify({ status: 'disabled' }),
    })
    check('主管理员不可禁用', disablePrimary.status === 400)
    const deletePrimary = await fetch(`${BASE}/api/admin/users/${primaryAdmin?.id}`, {
      method: 'DELETE', headers: adminAuth,
    })
    check('主管理员不可删除', deletePrimary.status === 400)

    const disabled = await fetch(`${BASE}/api/admin/users/${managedAdminId}/status`, {
      method: 'PATCH', headers: adminAuth, body: JSON.stringify({ status: 'disabled' }),
    })
    check('禁用普通后台账号 200', disabled.status === 200 && (await j(disabled)).admin?.status === 'disabled')
    const disabledTokenMe = await fetch(`${BASE}/api/admin/auth/me`, { headers: accountAuth })
    check('禁用后旧 token 立即失效', disabledTokenMe.status === 401)
    const disabledLogin = await accountLogin(initialPassword)
    check('禁用后正确密码登录 403', disabledLogin.status === 403)

    const enabled = await fetch(`${BASE}/api/admin/users/${managedAdminId}/status`, {
      method: 'PATCH', headers: adminAuth, body: JSON.stringify({ status: 'normal' }),
    })
    check('恢复普通后台账号 200', enabled.status === 200 && (await j(enabled)).admin?.status === 'normal')
    const enabledLogin = await accountLogin(initialPassword)
    const enabledBody = await j(enabledLogin)
    const enabledAuth = { 'Content-Type': 'application/json', Authorization: `Bearer ${enabledBody.token}` }
    check('恢复后可重新登录', enabledLogin.status === 200)

    const weakReset = await fetch(`${BASE}/api/admin/users/${managedAdminId}/password`, {
      method: 'PUT', headers: adminAuth, body: JSON.stringify({ password: 'short' }),
    })
    check('重置后台账号弱密码 400', weakReset.status === 400)
    const reset = await fetch(`${BASE}/api/admin/users/${managedAdminId}/password`, {
      method: 'PUT', headers: adminAuth, body: JSON.stringify({ password: nextPassword }),
    })
    check('主账号重置普通后台账号密码 200', reset.status === 200)
    const oldTokenMe = await fetch(`${BASE}/api/admin/auth/me`, { headers: enabledAuth })
    check('重置密码后旧 token 立即失效', oldTokenMe.status === 401)
    const oldPasswordLogin = await accountLogin(initialPassword)
    check('重置密码后旧密码登录 401', oldPasswordLogin.status === 401)
    const nextLogin = await accountLogin(nextPassword)
    const nextBody = await j(nextLogin)
    check('重置密码后新密码登录 200', nextLogin.status === 200)

    const deleted = await fetch(`${BASE}/api/admin/users/${managedAdminId}`, {
      method: 'DELETE', headers: adminAuth,
    })
    check('删除普通后台账号 200', deleted.status === 200 && (await j(deleted)).deleted === true)
    managedAdminId = 0
    const deletedTokenMe = await fetch(`${BASE}/api/admin/auth/me`, {
      headers: { Authorization: `Bearer ${nextBody.token}` },
    })
    check('删除后旧 token 立即失效', deletedTokenMe.status === 401)
    const deletedLogin = await accountLogin(nextPassword)
    check('删除后登录 401', deletedLogin.status === 401)
  }
  finally {
    if (managedAdminId) {
      await fetch(`${BASE}/api/admin/users/${managedAdminId}`, { method: 'DELETE', headers: adminAuth })
    }
  }
}

// 系统设置（公开读取、管理员全量更新，结束时恢复原值）
{
  const initial = await fetch(`${BASE}/api/settings`)
  const initialBody = await j(initial)
  originalSettings = initialBody.settings
  check(
    'GET /api/settings 公开返回完整默认结构',
    initial.status === 200 && ['site_name', 'site_description', 'site_logo_url', 'site_favicon_url']
      .every(key => typeof originalSettings?.[key] === 'string')
  )

  const noTokenDefaults = await fetch(`${BASE}/api/settings/defaults`)
  check('GET /api/settings/defaults 无 token 401', noTokenDefaults.status === 401)
  const initialDefaultsResponse = await fetch(`${BASE}/api/settings/defaults`, { headers: adminAuth })
  originalDefaults = (await j(initialDefaultsResponse)).defaults
  check(
    'GET /api/settings/defaults 返回内置或已保存默认快照',
    initialDefaultsResponse.status === 200 && ['site_name', 'site_description', 'site_logo_url', 'site_favicon_url']
      .every(key => typeof originalDefaults?.[key] === 'string')
  )

  const noToken = await fetch(`${BASE}/api/settings`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(originalSettings),
  })
  check('PUT /api/settings 无 token 401', noToken.status === 401)

  const invalid = await fetch(`${BASE}/api/settings`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ ...originalSettings, site_name: ' ', site_favicon_url: 'javascript:alert(1)' }),
  })
  check('PUT /api/settings 拒绝空名称与危险图标协议', invalid.status === 400)

  const next = {
    ...originalSettings,
    site_name: '冒烟测试商城',
    site_description: '系统设置持久化回归',
    site_logo_url: '/uploads/settings/smoke-logo.png',
    site_favicon_url: '/uploads/settings/smoke-favicon.png',
  }
  const updated = await fetch(`${BASE}/api/settings`, {
    method: 'PUT', headers: adminAuth, body: JSON.stringify(next),
  })
  const updatedBody = await j(updated)
  check(
    'PUT /api/settings 200 + 返回已保存设置',
    updated.status === 200 && updatedBody.settings?.site_name === next.site_name &&
      updatedBody.settings?.site_favicon_url === next.site_favicon_url
  )

  const persisted = await j(await fetch(`${BASE}/api/settings`))
  check('GET /api/settings 无需鉴权即可读取已持久化设置', persisted.settings?.site_description === next.site_description)

  const noTokenSaveDefaults = await fetch(`${BASE}/api/settings/defaults`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next),
  })
  check('PUT /api/settings/defaults 无 token 401', noTokenSaveDefaults.status === 401)
  const savedDefaults = await fetch(`${BASE}/api/settings/defaults`, {
    method: 'PUT', headers: adminAuth, body: JSON.stringify(next),
  })
  const savedDefaultsBody = await j(savedDefaults)
  check(
    'PUT /api/settings/defaults 保存当前配置快照且不改当前设置',
    savedDefaults.status === 200 && savedDefaultsBody.defaults?.site_name === next.site_name &&
      savedDefaultsBody.defaults?.site_favicon_url === next.site_favicon_url
  )

  await fetch(`${BASE}/api/settings`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ ...originalSettings, site_name: '等待恢复默认的临时名称' }),
  })
  const noTokenRestore = await fetch(`${BASE}/api/settings/restore-defaults`, { method: 'POST' })
  check('POST /api/settings/restore-defaults 无 token 401', noTokenRestore.status === 401)
  const restoredDefaults = await fetch(`${BASE}/api/settings/restore-defaults`, {
    method: 'POST', headers: adminAuth,
  })
  const restoredDefaultsBody = await j(restoredDefaults)
  check(
    'POST /api/settings/restore-defaults 用自定义快照覆盖当前设置',
    restoredDefaults.status === 200 && restoredDefaultsBody.settings?.site_name === next.site_name &&
      restoredDefaultsBody.settings?.site_description === next.site_description
  )
  const persistedDefaults = await j(await fetch(`${BASE}/api/settings/defaults`, { headers: adminAuth }))
  check('恢复当前设置不会清空默认配置快照', persistedDefaults.defaults?.site_name === next.site_name)

  const restoredOriginalDefaults = await fetch(`${BASE}/api/settings/defaults`, {
    method: 'PUT', headers: adminAuth, body: JSON.stringify(originalDefaults),
  })
  check('恢复冒烟前的默认配置快照', restoredOriginalDefaults.status === 200)
  const restored = await fetch(`${BASE}/api/settings`, {
    method: 'PUT', headers: adminAuth, body: JSON.stringify(originalSettings),
  })
  check('恢复冒烟前的系统设置', restored.status === 200)
}

// 种子数据与公开商品过滤
let productId
{
  const r = await fetch(`${BASE}/api/products?pageSize=100`, { headers: adminAuth })
  const { products } = await j(r)
  check('GET /api/products 管理端返回种子数据', r.status === 200 && products.length >= 8, `n=${products.length}`)
  productId = products[0].id

  const publicList = await fetch(`${BASE}/api/products?pageSize=100`)
  const publicBody = await j(publicList)
  check(
    '公开商品列表只返回上架商品',
    publicList.status === 200 && publicBody.products.length > 0 && publicBody.products.every((p) => p.status === 'on')
  )

  check(
    '商品列表带 skus 且派生字段与 SKU 汇总一致',
    products.every(
      (p) =>
        Array.isArray(p.skus) &&
        p.skus.length >= 1 &&
        p.price === Math.min(...p.skus.map((s) => s.price)) &&
        p.stock === p.skus.reduce((sum, s) => sum + s.stock, 0)
    )
  )

  // data.db 为真实开发库，种子商品的状态/库存可能已被手工改动；统计正确性以「与列表数据对账」为准（阈值 LOW_STOCK_THRESHOLD=10）
  const s = await j(await fetch(`${BASE}/api/stats`, { headers: adminAuth }))
  const expectStats = {
    total: products.length,
    onShelf: products.filter((p) => p.status === 'on').length,
    offShelf: products.filter((p) => p.status === 'off').length,
    lowStock: products.filter((p) => p.stock < 10).length,
  }
  check(
    'GET /api/stats 统计正确',
    s.total === expectStats.total && s.onShelf === expectStats.onShelf && s.offShelf === expectStats.offShelf && s.lowStock === expectStats.lowStock,
    JSON.stringify(s)
  )

  const q = await j(await fetch(`${BASE}/api/products?search=${encodeURIComponent('耳机')}`, { headers: adminAuth }))
  const hitEarphone = (p) => p.name.includes('耳机') || (p.description ?? '').includes('耳机')
  check(
    '搜索「耳机」结果与全量列表对账',
    q.products.length === products.filter(hitEarphone).length && q.products.every(hitEarphone),
    `n=${q.products.length} expect=${products.filter(hitEarphone).length}`
  )

  const offCreate = await fetch(`${BASE}/api/products`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({
      name: '公开过滤测试', category: '测试', price: 1, stock: 1, description: '', status: 'off',
      images: [], skus: [{ name: '默认规格', price: 1, stock: 1 }],
    }),
  })
  const offBody = await j(offCreate)
  offProductId = offBody.product?.id ?? 0
  check('创建下架商品用于公开过滤回归', offCreate.status === 201 && offProductId > 0)

  const filtered = await j(await fetch(`${BASE}/api/products?search=${encodeURIComponent('公开过滤测试')}&status=off`))
  check('公开列表传 status=off 也无法查看下架商品', !filtered.products.some((p) => p.id === offProductId))
  const adminFiltered = await j(await fetch(
    `${BASE}/api/products?search=${encodeURIComponent('公开过滤测试')}&status=off`, { headers: adminAuth }
  ))
  check('管理端仍可筛选下架商品', adminFiltered.products.some((p) => p.id === offProductId && p.status === 'off'))

  const publicDetail = await fetch(`${BASE}/api/products/${offProductId}`)
  check('公开详情对下架商品返回 404', publicDetail.status === 404)
  const adminDetail = await fetch(`${BASE}/api/products/${offProductId}`, { headers: adminAuth })
  check('管理端可查看下架商品详情', adminDetail.status === 200 && (await j(adminDetail)).product?.id === offProductId)
}

// 参数校验
{
  const r = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({ name: '', price: -1 }),
  })
  const b = await j(r)
  check('POST 非法数据 400 + errors 数组', r.status === 400 && Array.isArray(b.errors) && b.errors.length >= 3, b.errors?.join('；'))

  const noSku = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({ name: '无规格商品', price: 1, stock: 1 }),
  })
  check('POST 缺少规格 400', noSku.status === 400)

  const decimalStock = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({
      name: '小数库存校验', category: '测试', price: 1, stock: '1.9', description: '', status: 'on', images: [],
      skus: [{ name: '默认规格', price: 1, stock: '1.9' }],
    }),
  })
  const decimalBody = await j(decimalStock)
  check(
    'POST 商品与 SKU 小数库存 400，不再静默截断',
    decimalStock.status === 400 &&
      decimalBody.errors?.includes('库存必须是不小于 0 的整数') &&
      decimalBody.errors?.includes('规格 1 库存必须是不小于 0 的整数'),
    decimalBody.errors?.join('；')
  )
}

// 图片上传
let uploadedUrl
{
  const fd = new FormData()
  fd.append('file', new Blob([PNG], { type: 'image/png' }), 't.png')
  const r = await fetch(`${BASE}/api/uploads/product`, { method: 'POST', headers: { Authorization: adminAuth.Authorization }, body: fd })
  const b = await j(r)
  uploadedUrl = b.url
  check('POST /api/uploads/product 201 + 商品桶路径', r.status === 201 && /^\/uploads\/product\/.+\.png$/.test(b.url ?? ''), b.url)

  const img = await fetch(`${BASE}${uploadedUrl}`)
  check(
    '上传文件可访问且保留 PNG Content-Type',
    img.status === 200 && img.headers.get('content-type') === 'image/png' &&
      (await img.arrayBuffer()).byteLength === PNG.length
  )

  const fakeFd = new FormData()
  fakeFd.append('file', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'fake.png')
  const fake = await fetch(`${BASE}/api/uploads/product`, {
    method: 'POST', headers: { Authorization: adminAuth.Authorization }, body: fakeFd,
  })
  check('伪造 PNG 内容被魔数校验拒绝 400', fake.status === 400)

  const mismatchFd = new FormData()
  mismatchFd.append('file', new Blob([PNG], { type: 'image/jpeg' }), 'mismatch.jpg')
  const mismatch = await fetch(`${BASE}/api/uploads/product`, {
    method: 'POST', headers: { Authorization: adminAuth.Authorization }, body: mismatchFd,
  })
  check('实际 PNG 但声明 JPEG 被拒绝 400', mismatch.status === 400)
}

// 商品 CRUD（创建/更新均需携带 skus，价格/库存以规格为准派生）
{
  const create = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({
      name: '冒烟测试商品', category: '测试', price: 9.9, stock: 5, description: '', status: 'on',
      images: [uploadedUrl], skus: [{ name: '默认规格', price: 9.9, stock: 5 }],
    }),
  })
  const cb = await j(create)
  check('POST 创建商品 201 + 图片关联', create.status === 201 && cb.product?.images?.[0] === uploadedUrl, `id=${cb.product?.id}`)
  check('创建商品写入规格且派生字段一致', cb.product?.skus?.length === 1 && cb.product?.price === 9.9 && cb.product?.stock === 5)

  const detail = await fetch(`${BASE}/api/products/${cb.product.id}`)
  const detailBody = await j(detail)
  check(
    'GET /:id 返回商品详情（含 skus）',
    detail.status === 200 && detailBody.product?.id === cb.product.id && detailBody.product.images[0] === uploadedUrl &&
      detailBody.product.skus?.length === 1
  )

  const noDetail = await fetch(`${BASE}/api/products/99999`)
  check('GET /:id 不存在 404', noDetail.status === 404)

  const update = await fetch(`${BASE}/api/products/${cb.product.id}`, {
    method: 'PUT',
    headers: adminAuth,
    body: JSON.stringify({
      name: '冒烟测试商品 v2', category: '测试', price: 19.9, stock: 3, description: '', status: 'off',
      images: [], skus: [{ name: '升级版', price: 19.9, stock: 3 }],
    }),
  })
  const ub = await j(update)
  check(
    'PUT 更新商品（规格全量替换）',
    update.status === 200 && ub.product.name === '冒烟测试商品 v2' && ub.product.status === 'off' && ub.product.images.length === 0 &&
      ub.product.skus?.length === 1 && ub.product.skus[0].name === '升级版' && ub.product.price === 19.9 && ub.product.stock === 3
  )

  const patch = await fetch(`${BASE}/api/products/${cb.product.id}/status`, {
    method: 'PATCH',
    headers: adminAuth,
    body: JSON.stringify({ status: 'on' }),
  })
  check('PATCH 上下架', patch.status === 200 && (await j(patch)).product.status === 'on')

  const del = await fetch(`${BASE}/api/products/${cb.product.id}`, { method: 'DELETE', headers: adminAuth })
  check('DELETE 删除商品', del.status === 200 && (await j(del)).ok === true)
}

// 分类 CRUD + 重命名联动
{
  const create = await fetch(`${BASE}/api/categories`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({ name: '冒烟分类' }),
  })
  const cb = await j(create)
  check('POST 创建分类 201 + product_count', create.status === 201 && cb.category?.product_count === 0)

  const dup = await fetch(`${BASE}/api/categories`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({ name: '冒烟分类' }),
  })
  check('重复分类 400', dup.status === 400)

  const rename = await fetch(`${BASE}/api/categories/${cb.category.id}`, {
    method: 'PUT',
    headers: adminAuth,
    body: JSON.stringify({ name: '冒烟分类2' }),
  })
  check('PUT 重命名分类', rename.status === 200 && (await j(rename)).category.name === '冒烟分类2')

  const del = await fetch(`${BASE}/api/categories/${cb.category.id}`, { method: 'DELETE', headers: adminAuth })
  check('DELETE 空分类', del.status === 200)

  const used = db_categories_has_products()
  async function db_categories_has_products() {
    // 数码配件分类有商品，删除应被拒
    const list = await j(await fetch(`${BASE}/api/categories`))
    const digital = list.categories.find((c) => c.name === '数码配件')
    const r = await fetch(`${BASE}/api/categories/${digital.id}`, { method: 'DELETE', headers: adminAuth })
    return r.status === 400
  }
  check('DELETE 有商品的分类被拒绝', await used)
}

// 列表查询：分页 / 排序 / 分类筛选 / 低库存筛选（管理端与全量列表对账，须在增删用例前跑）
{
  const all = (await j(await fetch(`${BASE}/api/products?pageSize=100`, { headers: adminAuth }))).products

  const p2 = await j(await fetch(`${BASE}/api/products?page=2&pageSize=5`, { headers: adminAuth }))
  check(
    '分页 page=2&pageSize=5',
    p2.page === 2 && p2.products.length === Math.min(5, Math.max(0, p2.total - 5)),
    `n=${p2.products.length} total=${p2.total}`
  )

  const asc = await j(await fetch(`${BASE}/api/products?sort=price&order=asc`, { headers: adminAuth }))
  const prices = asc.products.map((p) => p.price)
  check('价格升序排序', prices.every((v, i) => i === 0 || prices[i - 1] <= v), prices.join(','))

  let inheritedSortsSafe = true
  for (const sort of ['constructor', '__proto__', 'toString']) {
    const r = await fetch(`${BASE}/api/products?sort=${encodeURIComponent(sort)}`, { headers: adminAuth })
    inheritedSortsSafe = inheritedSortsSafe && r.status === 200 && Array.isArray((await j(r)).products)
  }
  check('排序白名单拒绝原型链继承键且不返回 500', inheritedSortsSafe)

  const cat = await j(await fetch(`${BASE}/api/products?category=${encodeURIComponent('数码配件')}`, { headers: adminAuth }))
  const catExpect = all.filter((p) => p.category === '数码配件').length
  check('按分类筛选', cat.total === catExpect && cat.products.every((p) => p.category === '数码配件'), `total=${cat.total} expect=${catExpect}`)

  const low = await j(await fetch(`${BASE}/api/products?lowStock=1`, { headers: adminAuth }))
  const lowExpect = all.filter((p) => p.stock < 10).length
  check('低库存筛选', low.total === lowExpect && low.products.every((p) => p.stock < 10), `total=${low.total} expect=${lowExpect}`)
}

// 库存调整（单规格商品走 PATCH /:id/stock，代理到唯一规格）
{
  const create = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({
      name: '库存测试', category: '测试', price: 1, stock: 5, description: '', status: 'on',
      images: [], skus: [{ name: '默认规格', price: 1, stock: 5 }],
    }),
  })
  const { product } = await j(create)

  const add = await fetch(`${BASE}/api/products/${product.id}/stock`, {
    method: 'PATCH',
    headers: adminAuth,
    body: JSON.stringify({ delta: 5 }),
  })
  const addBody = await j(add)
  check(
    'PATCH /stock 入库 +5（规格与派生库存同步）',
    add.status === 200 && addBody.product.stock === 10 && addBody.product.skus?.[0]?.stock === 10
  )

  const over = await fetch(`${BASE}/api/products/${product.id}/stock`, {
    method: 'PATCH',
    headers: adminAuth,
    body: JSON.stringify({ delta: -100 }),
  })
  check('PATCH /stock 库存不足 400', over.status === 400)

  const zero = await fetch(`${BASE}/api/products/${product.id}/stock`, {
    method: 'PATCH',
    headers: adminAuth,
    body: JSON.stringify({ delta: 0 }),
  })
  check('PATCH /stock 非法 delta 400', zero.status === 400)

  // 复制商品
  const dup = await fetch(`${BASE}/api/products/${product.id}/duplicate`, { method: 'POST', headers: adminAuth })
  const db = await j(dup)
  check(
    'POST /:id/duplicate 复制为下架副本（规格一并复制）',
    dup.status === 201 && db.product.name.endsWith('副本') && db.product.status === 'off' && db.product.stock === 10 &&
      db.product.skus?.length === 1 && db.product.skus[0].stock === 10
  )
  await fetch(`${BASE}/api/products/${db.product.id}`, { method: 'DELETE', headers: adminAuth })

  await fetch(`${BASE}/api/products/${product.id}`, { method: 'DELETE', headers: adminAuth })
}

// 多规格商品（SKU）与库存流水
{
  const create = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({
      name: '多规格冒烟', category: '测试', price: 10, stock: 12, description: '', status: 'on', images: [],
      skus: [
        { name: '红色', price: 10, stock: 5 },
        { name: '蓝色', price: 20, stock: 7 },
      ],
    }),
  })
  const cb = await j(create)
  const red = cb.product?.skus?.[0]
  check(
    'POST 创建双规格商品 201 + 派生 price/stock 正确',
    create.status === 201 && cb.product?.skus?.length === 2 && cb.product?.price === 10 && cb.product?.stock === 12,
    `price=${cb.product?.price} stock=${cb.product?.stock}`
  )

  const detail = await j(await fetch(`${BASE}/api/products/${cb.product.id}`))
  check(
    'GET /:id 详情 skus 与派生字段一致',
    detail.product?.skus?.length === 2 &&
      detail.product.price === Math.min(...detail.product.skus.map((s) => s.price)) &&
      detail.product.stock === detail.product.skus.reduce((sum, s) => sum + s.stock, 0)
  )

  const noTokenLogs = await fetch(`${BASE}/api/products/${cb.product.id}/stock-logs`)
  check('GET /:id/stock-logs 无 token 401', noTokenLogs.status === 401)

  const multiPatch = await fetch(`${BASE}/api/products/${cb.product.id}/stock`, {
    method: 'PATCH', headers: adminAuth, body: JSON.stringify({ delta: 1 }),
  })
  check('PATCH /:id/stock 多规格商品 400', multiPatch.status === 400)

  const skuPatch = await fetch(`${BASE}/api/products/${cb.product.id}/skus/${red.id}/stock`, {
    method: 'PATCH', headers: adminAuth, body: JSON.stringify({ delta: 3 }),
  })
  const sp = await j(skuPatch)
  check(
    'PATCH /:id/skus/:skuId/stock 入库 +3 且派生 stock 同步',
    skuPatch.status === 200 && sp.product?.skus?.find((s) => s.id === red.id)?.stock === 8 && sp.product?.stock === 15,
    `stock=${sp.product?.stock}`
  )

  const skuOver = await fetch(`${BASE}/api/products/${cb.product.id}/skus/${red.id}/stock`, {
    method: 'PATCH', headers: adminAuth, body: JSON.stringify({ delta: -100 }),
  })
  check('PATCH /skus/:skuId/stock 库存不足 400', skuOver.status === 400)

  const skuMissing = await fetch(`${BASE}/api/products/${cb.product.id}/skus/999999/stock`, {
    method: 'PATCH', headers: adminAuth, body: JSON.stringify({ delta: 1 }),
  })
  check('PATCH /skus/:skuId/stock 规格不存在 404', skuMissing.status === 404)

  const logs = (await j(await fetch(`${BASE}/api/products/${cb.product.id}/stock-logs`, { headers: adminAuth }))).logs
  check(
    'stock-logs 含两条 init 流水',
    logs.filter((l) => l.reason === 'init').length === 2 &&
      logs.some((l) => l.reason === 'init' && l.sku_id === red.id && l.delta === 5 && l.stock_after === 5),
    JSON.stringify(logs.map((l) => [l.reason, l.sku_name, l.delta]))
  )
  check(
    'stock-logs 含 adjust 流水（+3 后库存 8）',
    logs.some((l) => l.reason === 'adjust' && l.sku_id === red.id && l.delta === 3 && l.stock_after === 8)
  )

  const blue = cb.product.skus[1]
  const edit = await fetch(`${BASE}/api/products/${cb.product.id}`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({
      ...cb.product,
      skus: [
        { ...red, stock: 9 },
        { ...blue, stock: 6 },
      ],
    }),
  })
  const editBody = await j(edit)
  check(
    '商品编辑库存后派生库存保持正确',
    edit.status === 200 && editBody.product?.stock === 15 &&
      editBody.product?.skus?.find((s) => s.id === red.id)?.stock === 9 &&
      editBody.product?.skus?.find((s) => s.id === blue.id)?.stock === 6
  )
  const editLogs = (await j(await fetch(`${BASE}/api/products/${cb.product.id}/stock-logs`, { headers: adminAuth }))).logs
  check(
    '商品编辑按新旧库存差写 adjust 流水',
    editLogs.some((l) => l.reason === 'adjust' && l.sku_id === red.id && l.delta === 1 && l.stock_after === 9 && l.ref === '商品编辑') &&
      editLogs.some((l) => l.reason === 'adjust' && l.sku_id === blue.id && l.delta === -1 && l.stock_after === 6 && l.ref === '商品编辑')
  )

  await fetch(`${BASE}/api/products/${cb.product.id}`, { method: 'DELETE', headers: adminAuth })
}

// 批量操作
{
  const mk = async (name) => {
    const r = await fetch(`${BASE}/api/products`, {
      method: 'POST',
      headers: adminAuth,
      body: JSON.stringify({
        name, category: '测试', price: 1, stock: 1, description: '', status: 'on',
        images: [], skus: [{ name: '默认规格', price: 1, stock: 1 }],
      }),
    })
    return (await j(r)).product.id
  }
  const ids = [await mk('批量测试A'), await mk('批量测试B')]

  const bs = await fetch(`${BASE}/api/products/batch-status`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({ ids, status: 'off' }),
  })
  check('POST /batch-status 批量下架', bs.status === 200 && (await j(bs)).updated === 2)

  const bd = await fetch(`${BASE}/api/products/batch-delete`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({ ids }),
  })
  check('POST /batch-delete 批量删除', bd.status === 200 && (await j(bd)).deleted === 2)
}

// CSV 导出
{
  const r = await fetch(`${BASE}/api/products/export.csv`, { headers: adminAuth })
  const buf = new Uint8Array(await r.arrayBuffer())
  const text = new TextDecoder().decode(buf)
  const hasBom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  check(
    'GET /export.csv 200 + BOM + 表头',
    r.status === 200 && (r.headers.get('content-type') ?? '').includes('text/csv') && hasBom && text.includes('名称')
  )
  check('商品 export.csv 表头含「规格数」列', text.includes('规格数'))

  const low = await fetch(`${BASE}/api/products/export.csv?lowStock=1`, { headers: adminAuth })
  const lowText = await low.text()
  check('export.csv 低库存过滤', lowText.includes('智能手环 9') && !lowText.includes('机械键盘'))

  const formulaValues = ['=2+2', '+2+2', '-2+2', '@SUM(1,1)']
  const formulaIds = []
  for (const name of formulaValues) {
    const created = await fetch(`${BASE}/api/products`, {
      method: 'POST', headers: adminAuth,
      body: JSON.stringify({
        name, category: 'CSV安全', price: 1, stock: 1, description: '', status: 'on',
        images: [], skus: [{ name: '默认规格', price: 1, stock: 1 }],
      }),
    })
    const body = await j(created)
    if (created.status === 201) formulaIds.push(body.product.id)
  }
  const formulaCsv = await fetch(`${BASE}/api/products/export.csv?category=${encodeURIComponent('CSV安全')}`, { headers: adminAuth })
  const formulaText = await formulaCsv.text()
  check(
    '商品 CSV 对 = + - @ 开头的值加单引号防公式注入',
    formulaCsv.status === 200 && formulaIds.length === formulaValues.length &&
      formulaValues.every((value) => formulaText.includes(`"'${value}"`))
  )
  for (const id of formulaIds) {
    await fetch(`${BASE}/api/products/${id}`, { method: 'DELETE', headers: adminAuth })
  }
}

// 分类排序与迁移删除
{
  const list = (await j(await fetch(`${BASE}/api/categories`))).categories
  const reversed = [...list].reverse().map((c) => c.id)
  const re = await fetch(`${BASE}/api/categories/reorder`, {
    method: 'PUT',
    headers: adminAuth,
    body: JSON.stringify({ ids: reversed }),
  })
  const reBody = await j(re)
  check('PUT /categories/reorder 生效', re.status === 200 && reBody.categories[0].id === list[list.length - 1].id)

  const badRe = await fetch(`${BASE}/api/categories/reorder`, {
    method: 'PUT',
    headers: adminAuth,
    body: JSON.stringify({ ids: [reversed[0]] }),
  })
  check('PUT /categories/reorder 非法 ids 400', badRe.status === 400)

  // 迁移删除：源分类有商品时无 migrateTo 拒绝，带 migrateTo 则迁移后删除
  const mkCat = async (name) => {
    const r = await fetch(`${BASE}/api/categories`, {
      method: 'POST',
      headers: adminAuth,
      body: JSON.stringify({ name }),
    })
    return (await j(r)).category
  }
  const src = await mkCat('迁移源')
  const dst = await mkCat('迁移目标')
  const pr = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({
      name: '待迁移商品', category: '迁移源', price: 1, stock: 1, description: '', status: 'on',
      images: [], skus: [{ name: '默认规格', price: 1, stock: 1 }],
    }),
  })
  const { product: mp } = await j(pr)

  const noMigrate = await fetch(`${BASE}/api/categories/${src.id}`, { method: 'DELETE', headers: adminAuth })
  check('有商品的分类无 migrateTo 删除 400', noMigrate.status === 400)

  const mig = await fetch(`${BASE}/api/categories/${src.id}?migrateTo=${encodeURIComponent('迁移目标')}`, { method: 'DELETE', headers: adminAuth })
  const migBody = await j(mig)
  const moved = await j(await fetch(`${BASE}/api/products?category=${encodeURIComponent('迁移目标')}`))
  check(
    'migrateTo 迁移删除成功且商品已迁移',
    mig.status === 200 && migBody.migrated === 1 && moved.products.some((p) => p.id === mp.id)
  )

  await fetch(`${BASE}/api/products/${mp.id}`, { method: 'DELETE', headers: adminAuth })
  await fetch(`${BASE}/api/categories/${dst.id}`, { method: 'DELETE', headers: adminAuth })
}

// 登录鉴权与地址管理（Mock 模式：openid = dev_<code>）
{
  const invalidCodes = ['../admin', 'code with space', 'x'.repeat(65)]
  let invalidCodesRejected = true
  for (const code of invalidCodes) {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.231' },
      body: JSON.stringify({ code }),
    })
    const body = await j(r)
    invalidCodesRejected = invalidCodesRejected && r.status === 400 && Array.isArray(body.errors)
  }
  check('Mock 登录拒绝路径字符、空格与超长 code', invalidCodesRejected)

  const longNick = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.232' },
    body: JSON.stringify({ code: 'invalid-long-nick', nickName: 'x'.repeat(25) }),
  })
  check('登录拒绝超过 24 字昵称', longNick.status === 400)

  const invalidAvatar = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.232' },
    body: JSON.stringify({ code: 'invalid-avatar-url', avatarUrl: 'not-a-url' }),
  })
  check('登录拒绝非法头像 URL', invalidAvatar.status === 400)

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'smoke-user-1' }),
  })
  const lb = await j(login)
  check('POST /auth/login Mock 登录 200 + token', login.status === 200 && typeof lb.token === 'string' && lb.user?.openid === 'dev_smoke-user-1')
  const token = lb.token
  const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }

  const userAvatarFd = new FormData()
  userAvatarFd.append('file', new Blob([PNG], { type: 'image/png' }), 'user-avatar.png')
  const userAvatarUpload = await fetch(`${BASE}/api/uploads/avatar`, {
    method: 'POST', headers: { Authorization: auth.Authorization }, body: userAvatarFd,
  })
  const userAvatarBody = await j(userAvatarUpload)
  const userAvatarImage = userAvatarBody.url ? await fetch(`${BASE}${userAvatarBody.url}`) : null
  check(
    '买家头像进入 avatar 桶且同源读取成功',
    userAvatarUpload.status === 201 && userAvatarBody.url?.startsWith('/uploads/avatar/') &&
      userAvatarImage?.status === 200 && userAvatarImage.headers.get('content-type') === 'image/png' &&
      (await userAvatarImage.arrayBuffer()).byteLength === PNG.length
  )

  const deniedProductFd = new FormData()
  deniedProductFd.append('file', new Blob([PNG], { type: 'image/png' }), 'denied-product.png')
  const deniedProduct = await fetch(`${BASE}/api/uploads/product`, {
    method: 'POST', headers: { Authorization: auth.Authorization }, body: deniedProductFd,
  })
  const deniedSettingsFd = new FormData()
  deniedSettingsFd.append('file', new Blob([PNG], { type: 'image/png' }), 'denied-settings.png')
  const deniedSettings = await fetch(`${BASE}/api/uploads/settings`, {
    method: 'POST', headers: { Authorization: auth.Authorization }, body: deniedSettingsFd,
  })
  check('买家令牌不能上传商品或站点图片', deniedProduct.status === 401 && deniedSettings.status === 401)

  const userOffDetail = await fetch(`${BASE}/api/products/${offProductId}`, { headers: auth })
  check('普通用户令牌访问下架商品详情同样 404', userOffDetail.status === 404)
  await fetch(`${BASE}/api/products/${offProductId}`, { method: 'DELETE', headers: adminAuth })
  offProductId = 0

  const noToken = await fetch(`${BASE}/api/auth/me`)
  check('GET /auth/me 无 token 401', noToken.status === 401)

  const me = await fetch(`${BASE}/api/auth/me`, { headers: auth })
  const mb = await j(me)
  check('GET /auth/me 200', me.status === 200 && mb.user?.id === lb.user.id)

  const badToken = await fetch(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${token}x` } })
  check('GET /auth/me 篡改 token 401', badToken.status === 401)

  const profile = await fetch(`${BASE}/api/auth/me`, {
    method: 'PUT', headers: auth, body: JSON.stringify({ nick_name: '冒烟用户' }),
  })
  check('PUT /auth/me 更新昵称', profile.status === 200 && (await j(profile)).user?.nick_name === '冒烟用户')

  const emptyProfile = await fetch(`${BASE}/api/auth/me`, {
    method: 'PUT', headers: auth, body: JSON.stringify({}),
  })
  check('PUT /auth/me 空资料 400', emptyProfile.status === 400)

  const noAuthAddr = await fetch(`${BASE}/api/addresses`)
  check('GET /addresses 无 token 401', noAuthAddr.status === 401)

  // 历史运行残留的地址会干扰「首条自动默认」等断言，先清空（也是本段的最终清理方式）
  const stale = await j(await fetch(`${BASE}/api/addresses`, { headers: auth }))
  for (const a of stale.addresses) {
    await fetch(`${BASE}/api/addresses/${a.id}`, { method: 'DELETE', headers: auth })
  }

  const mkAddr = (detail, is_default) => fetch(`${BASE}/api/addresses`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ receiver: '张三', phone: '13800138000', province: '广东省', city: '深圳市', district: '南山区', detail, is_default }),
  })
  const a1 = await j(await mkAddr('科技园路 1 号'))
  check('POST /addresses 首条自动默认 201', a1.address?.is_default === 1, `id=${a1.address?.id}`)
  const a2 = await j(await mkAddr('软件园二期 5 栋'))
  check('POST /addresses 第二条非默认', a2.address?.is_default === 0)

  const badPhone = await fetch(`${BASE}/api/addresses`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ receiver: '张三', phone: '123', province: '', city: '', district: '', detail: 'x' }),
  })
  check('POST /addresses 非法手机号 400', badPhone.status === 400)

  const setDef = await fetch(`${BASE}/api/addresses/${a2.address.id}/default`, { method: 'PATCH', headers: auth })
  check('PATCH /addresses/:id/default 切换默认', setDef.status === 200 && (await j(setDef)).address?.is_default === 1)

  const list = await j(await fetch(`${BASE}/api/addresses`, { headers: auth }))
  check('GET /addresses 默认在前', list.addresses.length === 2 && list.addresses[0].id === a2.address.id)

  const upd = await fetch(`${BASE}/api/addresses/${a2.address.id}`, {
    method: 'PUT', headers: auth,
    body: JSON.stringify({ receiver: '李四', phone: '13900139000', province: '广东省', city: '广州市', district: '天河区', detail: '新详细地址', is_default: true }),
  })
  check('PUT /addresses/:id 更新', upd.status === 200 && (await j(upd)).address?.detail === '新详细地址')

  const del = await fetch(`${BASE}/api/addresses/${a2.address.id}`, { method: 'DELETE', headers: auth })
  check('DELETE 删除默认地址 200', del.status === 200)
  const after = await j(await fetch(`${BASE}/api/addresses`, { headers: auth }))
  check('删除默认后自动提新默认', after.addresses.length === 1 && after.addresses[0].is_default === 1 && after.addresses[0].id === a1.address.id)

  const adminWithUserToken = await fetch(`${BASE}/api/admin/orders`, { headers: auth })
  check('GET /admin/orders 用户 token 401', adminWithUserToken.status === 401)

  const shipmentsWithUserToken = await fetch(`${BASE}/api/admin/shipments`, { headers: auth })
  check('GET /admin/shipments 用户 token 401', shipmentsWithUserToken.status === 401)

  const integrationWithUserToken = await fetch(`${BASE}/api/admin/shipping-integration`, { headers: auth })
  check('GET /admin/shipping-integration 用户 token 401', integrationWithUserToken.status === 401)

  const users = await j(await fetch(`${BASE}/api/users`, { headers: adminAuth }))
  const u = users.users.find((x) => x.id === lb.user.id)
  check('GET /users 含新用户且地址数正确', !!u && u.address_count === 1, `address_count=${u?.address_count}`)
  check(
    'GET /users 默认分页与全量统计',
    users.page === 1 && users.pageSize === 10 && users.total >= 1 && users.addressTotal >= 1 && users.users.length <= 10,
    JSON.stringify({ total: users.total, addressTotal: users.addressTotal, page: users.page, pageSize: users.pageSize })
  )

  const profileWithUserToken = await fetch(`${BASE}/api/users/${lb.user.id}/profile`, {
    method: 'PUT', headers: auth, body: JSON.stringify({ nick_name: '越权昵称' }),
  })
  check('PUT /users/:id/profile 买家 token 401', profileWithUserToken.status === 401)
  const invalidAdminProfile = await fetch(`${BASE}/api/users/${lb.user.id}/profile`, {
    method: 'PUT', headers: adminAuth, body: JSON.stringify({ nick_name: '', avatar_url: 'javascript:alert(1)' }),
  })
  check('PUT /users/:id/profile 非法昵称与头像 400', invalidAdminProfile.status === 400)
  const adminProfile = await fetch(`${BASE}/api/users/${lb.user.id}/profile`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ nick_name: '后台修改昵称', avatar_url: '/uploads/avatar/smoke-user-avatar.png' }),
  })
  const adminProfileBody = await j(adminProfile)
  check(
    'PUT /users/:id/profile 管理员修改昵称和头像',
    adminProfile.status === 200 && adminProfileBody.user?.nick_name === '后台修改昵称' &&
      adminProfileBody.user?.avatar_url === '/uploads/avatar/smoke-user-avatar.png' && adminProfileBody.user?.openid === lb.user.openid
  )
  const profileMe = await j(await fetch(`${BASE}/api/auth/me`, { headers: auth }))
  check('管理端修改用户资料后 C 端同步可见', profileMe.user?.nick_name === '后台修改昵称')

  // 清理本段剩余地址，避免污染后续运行
  const rest = await j(await fetch(`${BASE}/api/addresses`, { headers: auth }))
  for (const a of rest.addresses) {
    await fetch(`${BASE}/api/addresses/${a.id}`, { method: 'DELETE', headers: auth })
  }
}

// 用户禁用 / 恢复（管理员操作；禁用后 C 端与登录均 403）
{
  // 若上次运行中断遗留禁用状态，先恢复，保证本组可重复执行
  const pre = await j(await fetch(`${BASE}/api/users`, { headers: adminAuth }))
  const preUser = pre.users.find((u) => u.openid === 'dev_smoke-user-ban')
  if (preUser?.status === 'disabled') {
    await fetch(`${BASE}/api/users/${preUser.id}/status`, {
      method: 'PATCH', headers: adminAuth, body: JSON.stringify({ status: 'normal' }),
    })
  }

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'smoke-user-ban' }),
  })
  const lb = await j(login)
  const banAuth = { 'Content-Type': 'application/json', Authorization: `Bearer ${lb.token}` }

  const badStatus = await fetch(`${BASE}/api/users/${lb.user.id}/status`, {
    method: 'PATCH', headers: adminAuth, body: JSON.stringify({ status: 'nope' }),
  })
  check('PATCH /users/:id/status 非法状态 400', badStatus.status === 400)

  const disable = await fetch(`${BASE}/api/users/${lb.user.id}/status`, {
    method: 'PATCH', headers: adminAuth, body: JSON.stringify({ status: 'disabled' }),
  })
  check('PATCH /users/:id/status 禁用 200', disable.status === 200 && (await j(disable)).user?.status === 'disabled')

  const me = await fetch(`${BASE}/api/auth/me`, { headers: banAuth })
  check('禁用后 C 端接口 403', me.status === 403)

  const cart = await fetch(`${BASE}/api/cart`, { headers: banAuth })
  check('禁用后购物车 403', cart.status === 403)

  const relogin = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'smoke-user-ban' }),
  })
  check('禁用后登录 403', relogin.status === 403)

  const enable = await fetch(`${BASE}/api/users/${lb.user.id}/status`, {
    method: 'PATCH', headers: adminAuth, body: JSON.stringify({ status: 'normal' }),
  })
  check('PATCH /users/:id/status 恢复 200', enable.status === 200 && (await j(enable)).user?.status === 'normal')

  const me2 = await fetch(`${BASE}/api/auth/me`, { headers: banAuth })
  check('恢复后 C 端接口 200', me2.status === 200)

  const relogin2 = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'smoke-user-ban' }),
  })
  check('恢复后登录 200', relogin2.status === 200)
}

// 购物车 + 订单 + 模拟支付全流程（加购/下单均按 SKU 进行）
{
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'smoke-user-2' }),
  })
  const { token, user: user2 } = await j(login)
  const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }

  // 清掉历史运行残留的地址，避免堆积（下单用地址快照，删除不影响已有订单）
  const staleAddr = await j(await fetch(`${BASE}/api/addresses`, { headers: auth }))
  for (const a of staleAddr.addresses) {
    await fetch(`${BASE}/api/addresses/${a.id}`, { method: 'DELETE', headers: auth })
  }

  const noToken = await fetch(`${BASE}/api/cart`)
  check('GET /cart 无 token 401', noToken.status === 401)

  const snapshotFd = new FormData()
  snapshotFd.append('file', new Blob([PNG], { type: 'image/png' }), 'order-snapshot.png')
  const snapshotUpload = await fetch(`${BASE}/api/uploads/product`, {
    method: 'POST', headers: { Authorization: adminAuth.Authorization }, body: snapshotFd,
  })
  snapshotUrl = (await j(snapshotUpload)).url ?? ''
  check('上传订单快照测试图片', snapshotUpload.status === 201 && snapshotUrl.startsWith('/uploads/'))

  const mkProduct = async (name, price, stock, images = []) => {
    const r = await fetch(`${BASE}/api/products`, {
      method: 'POST',
      headers: adminAuth,
      body: JSON.stringify({
        name, category: '测试', price, stock, description: '', status: 'on',
        images, skus: [{ name: '默认规格', price, stock }],
      }),
    })
    return (await j(r)).product
  }
  const p1 = await mkProduct('下单测试', 10, 3, [snapshotUrl])
  const p1Sku = p1.skus[0]

  const noSkuAdd = await fetch(`${BASE}/api/cart`, {
    method: 'POST', headers: auth, body: JSON.stringify({ product_id: p1.id, quantity: 1 }),
  })
  check('POST /cart 缺 sku_id 400', noSkuAdd.status === 400)

  const add = await fetch(`${BASE}/api/cart`, {
    method: 'POST', headers: auth, body: JSON.stringify({ product_id: p1.id, sku_id: p1Sku.id, quantity: 2 }),
  })
  const addBody = await j(add)
  check('POST /cart 加购 201 + 合计正确', add.status === 201 && addBody.total_quantity === 2 && addBody.total_amount === 20, JSON.stringify({ q: addBody.total_quantity, a: addBody.total_amount }))
  check('加购响应带 sku_id / sku_name', addBody.items[0]?.sku_id === p1Sku.id && addBody.items[0]?.sku_name === p1Sku.name)

  const overAdd = await fetch(`${BASE}/api/cart`, {
    method: 'POST', headers: auth, body: JSON.stringify({ product_id: p1.id, sku_id: p1Sku.id, quantity: 2 }),
  })
  check('POST /cart 累加后超库存 400', overAdd.status === 400)

  const upd = await fetch(`${BASE}/api/cart/${addBody.items[0].id}`, {
    method: 'PUT', headers: auth, body: JSON.stringify({ quantity: 3 }),
  })
  check('PUT /cart/:id 改量 200', upd.status === 200 && (await j(upd)).total_quantity === 3)

  const addr = await j(await fetch(`${BASE}/api/addresses`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ receiver: '王五', phone: '13700137000', province: '浙江省', city: '杭州市', district: '西湖区', detail: '文三路 100 号' }),
  }))

  const badOrder = await fetch(`${BASE}/api/orders`, {
    method: 'POST', headers: auth, body: JSON.stringify({ source: { type: 'nope' }, address_id: addr.address.id }),
  })
  check('POST /orders 非法 source 400', badOrder.status === 400)

  const create = await fetch(`${BASE}/api/orders`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ source: { type: 'cart', item_ids: [addBody.items[0].id] }, address_id: addr.address.id, remark: '=尽快发货' }),
  })
  const { order } = await j(create)
  check(
    'POST /orders 下单 201 + 金额/状态/快照正确',
    create.status === 201 && order?.total_amount === 30 && order?.status === 'pending' &&
      order?.items?.length === 1 && order.items[0].product_name === '下单测试' && order.items[0].price === 10 &&
      order?.receiver === '王五' && order?.remark === '=尽快发货' && /^WS\d{20}$/.test(order?.order_no ?? ''),
    `order_no=${order?.order_no}`
  )
  check('新订单未发货时快递信息为 null', order?.shipment === null)
  check(
    '订单明细快照带 sku_id / sku_name / product_image',
    order?.items?.[0]?.sku_id === p1Sku.id && order?.items?.[0]?.sku_name === p1Sku.name &&
      order?.items?.[0]?.product_image === snapshotUrl
  )

  const cartAfter = await j(await fetch(`${BASE}/api/cart`, { headers: auth }))
  check('下单后购物车已清空', cartAfter.items.length === 0)

  const pAfter = await j(await fetch(`${BASE}/api/products/${p1.id}`))
  check('下单后库存已扣减', pAfter.product.stock === 0 && pAfter.product.skus?.[0]?.stock === 0, `stock=${pAfter.product.stock}`)

  const noTokenLogs = await fetch(`${BASE}/api/products/${p1.id}/stock-logs`)
  check('stock-logs 无管理员 token 401', noTokenLogs.status === 401)

  const logs1 = (await j(await fetch(`${BASE}/api/products/${p1.id}/stock-logs`, { headers: adminAuth }))).logs
  check(
    'stock-logs 有 order 流水（delta 为负、ref 为订单号）',
    logs1.some((l) => l.reason === 'order' && l.delta === -3 && l.ref === order.order_no && l.stock_after === 0),
    JSON.stringify(logs1.map((l) => [l.reason, l.delta, l.ref]))
  )

  const soldOut = await fetch(`${BASE}/api/orders`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ source: { type: 'direct', product_id: p1.id, sku_id: p1Sku.id, quantity: 1 }, address_id: addr.address.id }),
  })
  check('库存耗尽再下单 400', soldOut.status === 400)

  const pay = await fetch(`${BASE}/api/orders/${order.id}/pay`, { method: 'POST', headers: auth })
  const payBody = await j(pay)
  check('POST /orders/:id/pay 模拟支付 200', pay.status === 200 && payBody.order?.status === 'paid' && !!payBody.order?.paid_at)

  const payAgain = await fetch(`${BASE}/api/orders/${order.id}/pay`, { method: 'POST', headers: auth })
  check('重复支付幂等 200', payAgain.status === 200 && (await j(payAgain)).order?.status === 'paid')

  const cancelPaid = await fetch(`${BASE}/api/orders/${order.id}/cancel`, { method: 'POST', headers: auth })
  check('已支付订单用户取消 400', cancelPaid.status === 400)

  const adminList = await j(await fetch(`${BASE}/api/admin/orders?keyword=${order.order_no}`, { headers: adminAuth }))
  check('GET /admin/orders 关键词搜索命中 + 买家昵称', adminList.total === 1 && adminList.orders[0].nick_name === '微信用户', `total=${adminList.total}`)

  const missingShipment = await fetch(`${BASE}/api/admin/orders/${order.id}/ship`, {
    method: 'POST', headers: adminAuth, body: JSON.stringify({}),
  })
  check('发货缺快递公司与运单号返回 400', missingShipment.status === 400)

  const invalidShipment = await fetch(`${BASE}/api/admin/orders/${order.id}/ship`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({ carrier_code: 'unknown', tracking_no: 'bad no' }),
  })
  check('发货拒绝非法承运商与运单号', invalidShipment.status === 400)

  const trackingNo = `SF${Date.now()}${Math.floor(Math.random() * 1000)}`
  const ship = await fetch(`${BASE}/api/admin/orders/${order.id}/ship`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({ carrier_code: 'sf', tracking_no: trackingNo }),
  })
  const shipBody = await j(ship)
  check(
    'POST /admin/orders/:id/ship 快递录单与发货同时成功',
    ship.status === 200 && shipBody.order?.status === 'shipped' &&
      shipBody.order?.shipment?.carrier_code === 'sf' && shipBody.order?.shipment?.carrier_name === '顺丰速运' &&
      shipBody.order?.shipment?.tracking_no === trackingNo
  )

  const shipmentList = await j(await fetch(
    `${BASE}/api/admin/shipments?keyword=${encodeURIComponent(trackingNo)}`,
    { headers: adminAuth }
  ))
  check(
    'GET /admin/shipments 按运单号搜索并关联订单',
    shipmentList.total === 1 && shipmentList.shipments?.[0]?.order_no === order.order_no &&
      shipmentList.shipments?.[0]?.receiver === '王五'
  )
  const shipmentId = shipBody.order?.shipment?.id
  const shipmentDetail = await fetch(`${BASE}/api/admin/shipments/${shipmentId}`, { headers: adminAuth })
  check('GET /admin/shipments/:id 快递详情 200', shipmentDetail.status === 200)

  // 自包含环境强制无快递100凭证：只验证配置与关闭状态，不调用真实第三方
  if (process.env.SMOKE_ORDER_TIMEOUT === '1') {
    const integrationResponse = await fetch(`${BASE}/api/admin/shipping-integration`, { headers: adminAuth })
    const integrationBody = await j(integrationResponse)
    check(
      '快递100默认关闭且不向前端返回 customer/key',
      integrationResponse.status === 200 && integrationBody.integration?.provider === 'kuaidi100' &&
        integrationBody.integration?.enabled === false && integrationBody.integration?.cache_seconds === 1800 &&
        integrationBody.integration?.credentials_configured === false &&
        !Object.hasOwn(integrationBody.integration ?? {}, 'customer') && !Object.hasOwn(integrationBody.integration ?? {}, 'key')
    )

    const invalidCache = await fetch(`${BASE}/api/admin/shipping-integration`, {
      method: 'PUT', headers: adminAuth,
      body: JSON.stringify({ enabled: false, cache_seconds: 1799 }),
    })
    check('快递100缓存低于 1800 秒返回 400', invalidCache.status === 400)

    const enableWithoutCredentials = await fetch(`${BASE}/api/admin/shipping-integration`, {
      method: 'PUT', headers: adminAuth,
      body: JSON.stringify({ enabled: true, cache_seconds: 1800 }),
    })
    check('缺少环境变量凭证时禁止启用快递100', enableWithoutCredentials.status === 400)

    const saveDisabledIntegration = await fetch(`${BASE}/api/admin/shipping-integration`, {
      method: 'PUT', headers: adminAuth,
      body: JSON.stringify({ enabled: false, cache_seconds: 3600 }),
    })
    const savedIntegration = await j(saveDisabledIntegration)
    check(
      '保存快递100非敏感配置',
      saveDisabledIntegration.status === 200 && savedIntegration.integration?.enabled === false &&
        savedIntegration.integration?.cache_seconds === 3600
    )

    const adminRefreshDisabled = await fetch(`${BASE}/api/admin/shipments/${shipmentId}/refresh`, {
      method: 'POST', headers: adminAuth, body: JSON.stringify({}),
    })
    check('对接停用时管理端刷新轨迹返回 400', adminRefreshDisabled.status === 400)
    const buyerRefreshDisabled = await fetch(`${BASE}/api/orders/${order.id}/shipment/refresh`, {
      method: 'POST', headers: auth, body: JSON.stringify({}),
    })
    check('对接停用时买家刷新轨迹返回 400', buyerRefreshDisabled.status === 400)
  }

  const correctedTrackingNo = `YTO${Date.now()}${Math.floor(Math.random() * 1000)}`
  const corrected = await fetch(`${BASE}/api/admin/shipments/${shipmentId}`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ carrier_code: 'yto', tracking_no: correctedTrackingNo }),
  })
  const correctedBody = await j(corrected)
  check(
    'PUT /admin/shipments/:id 修正公司与运单号',
    corrected.status === 200 && correctedBody.shipment?.carrier_code === 'yto' &&
      correctedBody.shipment?.carrier_name === '圆通速递' && correctedBody.shipment?.tracking_no === correctedTrackingNo &&
      correctedBody.shipment?.order_id === order.id
  )

  const buyerOrder = await j(await fetch(`${BASE}/api/orders/${order.id}`, { headers: auth }))
  check(
    '买家订单详情同步显示修正后的快递信息',
    buyerOrder.order?.shipment?.carrier_name === '圆通速递' && buyerOrder.order?.shipment?.tracking_no === correctedTrackingNo
  )

  const confirm = await fetch(`${BASE}/api/orders/${order.id}/confirm`, { method: 'POST', headers: auth })
  check('POST /orders/:id/confirm 确认收货 200', confirm.status === 200 && (await j(confirm)).order?.status === 'completed')
  completedOrderNo = order.order_no
  completedTrackingNo = correctedTrackingNo

  // 取消回补库存路径
  const p2 = await mkProduct('取消测试', 5, 2)
  const p2Sku = p2.skus[0]

  const directNoSku = await fetch(`${BASE}/api/orders`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ source: { type: 'direct', product_id: p2.id, quantity: 1 }, address_id: addr.address.id }),
  })
  check('direct 下单缺 sku_id 400', directNoSku.status === 400)

  const o2res = await fetch(`${BASE}/api/orders`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ source: { type: 'direct', product_id: p2.id, sku_id: p2Sku.id, quantity: 2 }, address_id: addr.address.id }),
  })
  const { order: o2 } = await j(o2res)
  check(
    'direct 下单带 sku_id 201 + 明细快照含 sku_name',
    o2res.status === 201 && o2?.items?.[0]?.sku_id === p2Sku.id && o2?.items?.[0]?.sku_name === p2Sku.name
  )

  const cancel = await fetch(`${BASE}/api/orders/${o2.id}/cancel`, { method: 'POST', headers: auth, body: JSON.stringify({}) })
  const cancelBody = await j(cancel)
  const p2After = await j(await fetch(`${BASE}/api/products/${p2.id}`))
  check(
    '取消订单 200 + 库存回补',
    cancel.status === 200 && cancelBody.order?.status === 'cancelled' && !!cancelBody.order?.cancelled_at && p2After.product.stock === 2,
    `stock=${p2After.product.stock}`
  )

  const logs2 = (await j(await fetch(`${BASE}/api/products/${p2.id}/stock-logs`, { headers: adminAuth }))).logs
  check(
    'stock-logs 有 cancel 回补流水（delta 为正、ref 为订单号）',
    logs2.some((l) => l.reason === 'cancel' && l.delta === 2 && l.ref === o2.order_no && l.stock_after === 2),
    JSON.stringify(logs2.map((l) => [l.reason, l.delta, l.ref]))
  )

  const cancelAgain = await fetch(`${BASE}/api/orders/${o2.id}/cancel`, { method: 'POST', headers: auth, body: JSON.stringify({}) })
  const p2AfterAgain = await j(await fetch(`${BASE}/api/products/${p2.id}`))
  const cancelLogsAgain = (await j(await fetch(`${BASE}/api/products/${p2.id}/stock-logs`, { headers: adminAuth }))).logs
  check(
    '重复取消返回 400 且不重复回补库存或流水',
    cancelAgain.status === 400 && p2AfterAgain.product?.stock === 2 &&
      cancelLogsAgain.filter((l) => l.reason === 'cancel' && l.ref === o2.order_no).length === 1
  )

  // 相同公司与运单号不可复用；录单冲突时订单状态更新也必须回滚
  const duplicateOrderRes = await fetch(`${BASE}/api/orders`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ source: { type: 'direct', product_id: p2.id, sku_id: p2Sku.id, quantity: 1 }, address_id: addr.address.id }),
  })
  const duplicateOrderBody = await j(duplicateOrderRes)
  await fetch(`${BASE}/api/orders/${duplicateOrderBody.order.id}/pay`, { method: 'POST', headers: auth })
  const duplicateShipment = await fetch(`${BASE}/api/admin/orders/${duplicateOrderBody.order.id}/ship`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({ carrier_code: 'yto', tracking_no: correctedTrackingNo }),
  })
  const duplicateOrderAfter = await j(await fetch(
    `${BASE}/api/admin/orders/${duplicateOrderBody.order.id}`,
    { headers: adminAuth }
  ))
  check(
    '重复运单发货返回 400 且订单保持待发货',
    duplicateShipment.status === 400 && duplicateOrderAfter.order?.status === 'paid' && duplicateOrderAfter.order?.shipment === null
  )
  const duplicateOrderCancel = await fetch(`${BASE}/api/admin/orders/${duplicateOrderBody.order.id}/cancel`, {
    method: 'POST', headers: adminAuth, body: JSON.stringify({ reason: '重复运单回归清理' }),
  })
  check('重复运单回归订单可正常取消', duplicateOrderCancel.status === 200)

  const crossCreate = await fetch(`${BASE}/api/products`, {
    method: 'POST', headers: adminAuth,
    body: JSON.stringify({
      name: '跨规格回补测试', category: '测试', price: 10, stock: 6, description: '', status: 'on', images: [],
      skus: [{ name: '红色', price: 10, stock: 1 }, { name: '蓝色', price: 10, stock: 5 }],
    }),
  })
  const crossBody = await j(crossCreate)
  const crossProduct = crossBody.product
  const crossRed = crossProduct.skus[0]
  const crossBlue = crossProduct.skus[1]
  const crossOrderRes = await fetch(`${BASE}/api/orders`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ source: { type: 'direct', product_id: crossProduct.id, sku_id: crossRed.id, quantity: 1 }, address_id: addr.address.id }),
  })
  const { order: crossOrder } = await j(crossOrderRes)
  await fetch(`${BASE}/api/orders/${crossOrder.id}/pay`, { method: 'POST', headers: auth })
  const crossSkusAfterCancel = [{ ...crossBlue, stock: 5 }]
  const blockedRemoval = await fetch(`${BASE}/api/products/${crossProduct.id}`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ ...crossProduct, skus: crossSkusAfterCancel }),
  })
  const crossAfterBlocked = await j(await fetch(`${BASE}/api/products/${crossProduct.id}`))
  check(
    '待处理订单引用规格时禁止删除且不改变库存',
    blockedRemoval.status === 400 && crossAfterBlocked.product?.skus?.length === 2 &&
      crossAfterBlocked.product?.skus?.find((s) => s.id === crossRed.id)?.stock === 0 &&
      crossAfterBlocked.product?.skus?.find((s) => s.id === crossBlue.id)?.stock === 5
  )

  const crossCancel = await fetch(`${BASE}/api/admin/orders/${crossOrder.id}/cancel`, {
    method: 'POST', headers: adminAuth, body: JSON.stringify({ reason: '规格删除保护回归' }),
  })
  const crossAfterCancel = await j(await fetch(`${BASE}/api/products/${crossProduct.id}`))
  check(
    '取消订单只回补原规格',
    crossCancel.status === 200 && crossAfterCancel.product?.skus?.find((s) => s.id === crossRed.id)?.stock === 1 &&
      crossAfterCancel.product?.skus?.find((s) => s.id === crossBlue.id)?.stock === 5
  )

  const allowedRemoval = await fetch(`${BASE}/api/products/${crossProduct.id}`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ ...crossAfterCancel.product, skus: crossSkusAfterCancel }),
  })
  const removalLogs = (await j(await fetch(`${BASE}/api/products/${crossProduct.id}/stock-logs`, { headers: adminAuth }))).logs
  check(
    '订单取消后允许删除规格并记录库存出库流水',
    allowedRemoval.status === 200 &&
      removalLogs.some((l) => l.reason === 'adjust' && l.sku_id === crossRed.id && l.delta === -1 && l.stock_after === 0 && l.ref === '商品编辑：规格已删除')
  )
  await fetch(`${BASE}/api/products/${crossProduct.id}`, { method: 'DELETE', headers: adminAuth })

  // 自包含测试将订单超时缩短为 2 秒；直接 pnpm smoke 不等待生产默认时长
  if (process.env.SMOKE_ORDER_TIMEOUT === '1') {
    const timeoutCreate = await fetch(`${BASE}/api/orders`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ source: { type: 'direct', product_id: p2.id, sku_id: p2Sku.id, quantity: 1 }, address_id: addr.address.id }),
    })
    const timeoutBody = await j(timeoutCreate)
    check('创建待支付订单用于超时关单回归', timeoutCreate.status === 201 && timeoutBody.order?.status === 'pending')

    let expiredOrder
    if (timeoutCreate.status === 201) {
      for (let i = 0; i < 30; i++) {
        const current = await j(await fetch(`${BASE}/api/orders/${timeoutBody.order.id}`, { headers: auth }))
        if (current.order?.status === 'cancelled') {
          expiredOrder = current.order
          break
        }
        await new Promise(resolve => setTimeout(resolve, 250))
      }
    }
    check(
      '超时未支付订单自动取消并记录原因',
      expiredOrder?.status === 'cancelled' && expiredOrder?.cancel_reason === '超时未支付，系统自动取消' && !!expiredOrder?.cancelled_at
    )
    const p2Timeout = await j(await fetch(`${BASE}/api/products/${p2.id}`))
    check('超时关单后库存回补且幂等', p2Timeout.product?.stock === 2, `stock=${p2Timeout.product?.stock}`)
    const timeoutLogs = (await j(await fetch(`${BASE}/api/products/${p2.id}/stock-logs`, { headers: adminAuth }))).logs
    check(
      '超时关单写入系统取消流水',
      timeoutLogs.some(l => l.reason === 'cancel' && l.ref === timeoutBody.order?.order_no && l.operator === 'system:order-timeout' && l.delta === 1)
    )
  }

  // 用户详情统计与该用户订单分页
  const ud = await j(await fetch(`${BASE}/api/users/${user2.id}`, { headers: adminAuth }))
  check(
    'GET /users/:id 详情含统计字段与地址',
    ud.user?.order_count >= 2 && typeof ud.user?.total_spent === 'number' && ud.user.total_spent >= 30 &&
      Array.isArray(ud.user?.addresses) && ud.user.address_count >= 1,
    JSON.stringify({ order_count: ud.user?.order_count, total_spent: ud.user?.total_spent })
  )

  const uo = await j(await fetch(`${BASE}/api/users/${user2.id}/orders?page=1&pageSize=1`, { headers: adminAuth }))
  check(
    'GET /users/:id/orders 分页结构正确',
    uo.orders?.length === 1 && uo.total >= 2 && uo.page === 1 && uo.pageSize === 1 && Array.isArray(uo.orders?.[0]?.items),
    `total=${uo.total}`
  )

  // 数据统计仪表盘（数据跨运行累积，只做相对断言；此刻 p1/p2 尚未删除）
  const dash = await j(await fetch(`${BASE}/api/admin/stats/dashboard?days=7`, { headers: adminAuth }))
  check(
    'GET /admin/stats/dashboard 结构正确',
    dash.days === 7 && dash.trend?.length === 7 && dash.statusDistribution?.length === 5 &&
      Array.isArray(dash.topProducts) && Array.isArray(dash.categorySales)
  )
  check(
    'dashboard 概览计入本单成交',
    dash.overview?.totalOrders >= 2 && dash.overview?.todayOrders >= 2 &&
      dash.overview?.todayRevenue >= 30 && dash.overview?.totalUsers >= 2,
    JSON.stringify(dash.overview)
  )
  check(
    'dashboard 分类分布含「测试」且成交件数 >= 3',
    dash.categorySales?.some((c) => c.category === '测试' && c.quantity >= 3),
    JSON.stringify(dash.categorySales)
  )
  const dash30 = await j(await fetch(`${BASE}/api/admin/stats/dashboard?days=30`, { headers: adminAuth }))
  check('dashboard days=30 趋势长度 30', dash30.days === 30 && dash30.trend?.length === 30)

  // 越权：另一个用户访问该订单 / 购物车项
  const other = await j(await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'smoke-user-3' }),
  }))
  const otherAuth = { 'Content-Type': 'application/json', Authorization: `Bearer ${other.token}` }
  const steal = await fetch(`${BASE}/api/orders/${order.id}`, { headers: otherAuth })
  check('越权访问他人订单 404', steal.status === 404)

  const userPage1 = await j(await fetch(`${BASE}/api/users?page=1&pageSize=2`, { headers: adminAuth }))
  const userPage2 = await j(await fetch(`${BASE}/api/users?page=2&pageSize=2`, { headers: adminAuth }))
  const pagedUsers = [...userPage1.users, ...userPage2.users]
  check(
    'GET /users 服务端分页结构与总数',
    userPage1.users.length === 2 && userPage2.users.length >= 1 &&
      userPage1.page === 1 && userPage2.page === 2 && userPage1.pageSize === 2 && userPage2.pageSize === 2 &&
      userPage1.total >= 4 && userPage1.total === userPage2.total && userPage1.addressTotal === userPage2.addressTotal,
    JSON.stringify({ total: userPage1.total, page1: userPage1.users.length, page2: userPage2.users.length })
  )
  check(
    'GET /users 分页按注册倒序且跨页不重叠',
    new Set(pagedUsers.map((u) => u.id)).size === pagedUsers.length &&
      pagedUsers.every((u, i) => i === 0 || pagedUsers[i - 1].id > u.id)
  )
  const cappedUsers = await j(await fetch(`${BASE}/api/users?page=1&pageSize=999`, { headers: adminAuth }))
  check('GET /users 单页上限 50', cappedUsers.pageSize === 50 && cappedUsers.users.length <= 50)

  await fetch(`${BASE}/api/products/${p1.id}`, { method: 'DELETE', headers: adminAuth })
  const snapshotAfterDelete = await fetch(`${BASE}${snapshotUrl}`)
  check('删除商品不会误删历史订单快照图片', snapshotAfterDelete.status === 200)
  await fetch(`${BASE}/api/products/${p2.id}`, { method: 'DELETE', headers: adminAuth })
  // 下单用的是地址快照，删除地址不影响已生成的订单
  await fetch(`${BASE}/api/addresses/${addr.address.id}`, { method: 'DELETE', headers: auth })
}

// 订单 CSV 导出 + 孤儿上传文件清理（管理端）
{
  const noToken = await fetch(`${BASE}/api/admin/orders/export.csv`)
  check('GET /admin/orders/export.csv 无 token 401', noToken.status === 401)

  const r = await fetch(`${BASE}/api/admin/orders/export.csv`, { headers: adminAuth })
  const buf = new Uint8Array(await r.arrayBuffer())
  const text = new TextDecoder().decode(buf)
  const hasBom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  check(
    'GET /admin/orders/export.csv 200 + BOM + 中文表头',
    r.status === 200 && (r.headers.get('content-type') ?? '').includes('text/csv') && hasBom &&
      text.includes('订单号') && text.includes('买家昵称')
  )

  const filtered = await fetch(
    `${BASE}/api/admin/orders/export.csv?status=completed&keyword=${encodeURIComponent(completedOrderNo)}`,
    { headers: adminAuth }
  )
  const fText = await filtered.text()
  check(
    '订单 export.csv 按状态 + 关键词过滤命中',
    filtered.status === 200 && fText.includes(completedOrderNo) && fText.includes('已完成')
  )
  check('订单 CSV 同样防御公式注入', fText.includes(`"'=尽快发货"`))
  check(
    '订单 CSV 包含快递公司与运单号',
    fText.includes('快递公司') && fText.includes('运单号') && fText.includes('圆通速递') && fText.includes(completedTrackingNo)
  )

  const noTokenClean = await fetch(`${BASE}/api/admin/uploads/cleanup`, { method: 'POST' })
  check('POST /admin/uploads/cleanup 无 token 401', noTokenClean.status === 401)
  const noTokenResourceList = await fetch(`${BASE}/api/admin/uploads`)
  check('GET /admin/uploads 无 token 401', noTokenResourceList.status === 401)
  const noTokenResourceDelete = await fetch(`${BASE}/api/admin/uploads/settings/missing.png`, { method: 'DELETE' })
  check('DELETE /admin/uploads/:type/:objectName 无 token 401', noTokenResourceDelete.status === 401)

  const faviconFd = new FormData()
  faviconFd.append('file', new Blob([PNG], { type: 'image/png' }), 'system-favicon.png')
  const faviconUpload = await fetch(`${BASE}/api/uploads/settings`, {
    method: 'POST', headers: { Authorization: adminAuth.Authorization }, body: faviconFd,
  })
  const faviconUrl = (await j(faviconUpload)).url ?? ''
  const faviconSetting = await fetch(`${BASE}/api/settings`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ ...originalSettings, site_favicon_url: faviconUrl }),
  })
  const faviconDefault = await fetch(`${BASE}/api/settings/defaults`, {
    method: 'PUT', headers: adminAuth,
    body: JSON.stringify({ ...originalDefaults, site_favicon_url: faviconUrl }),
  })
  check(
    '上传并设置当前及默认配置的网站 favicon',
    faviconUpload.status === 201 && faviconUrl.startsWith('/uploads/') && faviconSetting.status === 200 &&
      faviconDefault.status === 200
  )

  const faviconObjectName = faviconUrl.split('/').pop()
  const usedResourceResponse = await fetch(
    `${BASE}/api/admin/uploads?type=settings&usage=used&keyword=${encodeURIComponent(faviconObjectName)}`,
    { headers: adminAuth }
  )
  const usedResourceBody = await j(usedResourceResponse)
  const usedResource = usedResourceBody.resources?.find((resource) => resource.url === faviconUrl)
  check(
    'GET /admin/uploads 返回资源使用状态与当前/默认设置引用',
    usedResourceResponse.status === 200 && usedResourceBody.total === 1 && usedResource?.inUse === true &&
      usedResource?.referenceCount === 2 &&
      ['system_setting', 'system_setting_default'].every((source) =>
        usedResource?.references?.some((reference) => reference.source === source && reference.count === 1)
      ) && usedResourceBody.stats?.total >= 1,
    JSON.stringify(usedResource)
  )
  const usedResourceDelete = await fetch(`${BASE}${faviconUrl.replace('/uploads/', '/api/admin/uploads/')}`, {
    method: 'DELETE', headers: adminAuth,
  })
  const usedResourceDeleteBody = await j(usedResourceDelete)
  check(
    'DELETE /admin/uploads 使用中资源返回 409 且保留对象',
    usedResourceDelete.status === 409 && usedResourceDeleteBody.inUse === true &&
      usedResourceDeleteBody.referenceCount === 2 &&
      (await fetch(`${BASE}${faviconUrl}`)).status === 200,
    JSON.stringify(usedResourceDeleteBody)
  )

  const orphanFd = new FormData()
  orphanFd.append('file', new Blob([PNG], { type: 'image/png' }), 'manual-orphan.png')
  const orphanUpload = await fetch(`${BASE}/api/uploads/product`, {
    method: 'POST', headers: { Authorization: adminAuth.Authorization }, body: orphanFd,
  })
  const orphanUrl = (await j(orphanUpload)).url ?? ''
  const orphanObjectName = orphanUrl.split('/').pop() ?? ''
  const unusedResourceResponse = await fetch(
    `${BASE}/api/admin/uploads?type=product&usage=unused&keyword=${encodeURIComponent(orphanObjectName)}`,
    { headers: adminAuth }
  )
  const unusedResourceBody = await j(unusedResourceResponse)
  const unusedResource = unusedResourceBody.resources?.find((resource) => resource.url === orphanUrl)
  check(
    'GET /admin/uploads 可按未使用状态和文件名筛选',
    orphanUpload.status === 201 && unusedResourceResponse.status === 200 && unusedResourceBody.total === 1 &&
      unusedResource?.inUse === false && unusedResource?.referenceCount === 0 && unusedResource?.size === PNG.length,
    JSON.stringify(unusedResource)
  )
  const orphanDelete = await fetch(`${BASE}${orphanUrl.replace('/uploads/', '/api/admin/uploads/')}`, {
    method: 'DELETE', headers: adminAuth,
  })
  const orphanDeleteBody = await j(orphanDelete)
  check(
    'DELETE /admin/uploads 未使用资源删除成功并返回释放字节数',
    orphanDelete.status === 200 && orphanDeleteBody.deleted === true && orphanDeleteBody.freedBytes === PNG.length &&
      (await fetch(`${BASE}${orphanUrl}`)).status === 404,
    JSON.stringify(orphanDeleteBody)
  )
  const orphanDeleteAgain = await fetch(`${BASE}${orphanUrl.replace('/uploads/', '/api/admin/uploads/')}`, {
    method: 'DELETE', headers: adminAuth,
  })
  check('DELETE /admin/uploads 已删除对象重复删除返回 404', orphanDeleteAgain.status === 404)

  const clean = await fetch(`${BASE}/api/admin/uploads/cleanup`, { method: 'POST', headers: adminAuth })
  const cleanBody = await j(clean)
  check(
    'POST /admin/uploads/cleanup 返回 {deleted, freedBytes} 非负数字',
    clean.status === 200 && Number.isInteger(cleanBody.deleted) && cleanBody.deleted >= 0 &&
      Number.isInteger(cleanBody.freedBytes) && cleanBody.freedBytes >= 0,
    JSON.stringify(cleanBody)
  )
  const snapshotAfterCleanup = await fetch(`${BASE}${snapshotUrl}`)
  check('孤儿文件清理保留历史订单快照图片', snapshotAfterCleanup.status === 200)
  const faviconAfterCleanup = await fetch(`${BASE}${faviconUrl}`)
  check('孤儿文件清理保留系统设置中的 favicon', faviconAfterCleanup.status === 200)

  const restoredSettings = await fetch(`${BASE}/api/settings`, {
    method: 'PUT', headers: adminAuth, body: JSON.stringify(originalSettings),
  })
  check('清理回归结束后恢复系统 favicon', restoredSettings.status === 200)
  await fetch(`${BASE}/api/admin/uploads/cleanup`, { method: 'POST', headers: adminAuth })
  const faviconWithDefaultReference = await fetch(`${BASE}${faviconUrl}`)
  check('当前设置变更后仍保留默认快照引用的 favicon', faviconWithDefaultReference.status === 200)

  const restoredDefaults = await fetch(`${BASE}/api/settings/defaults`, {
    method: 'PUT', headers: adminAuth, body: JSON.stringify(originalDefaults),
  })
  check('清理回归结束后恢复默认 favicon', restoredDefaults.status === 200)
  await fetch(`${BASE}/api/admin/uploads/cleanup`, { method: 'POST', headers: adminAuth })
  const removedFavicon = await fetch(`${BASE}${faviconUrl}`)
  check('当前与默认配置均取消引用后可清理临时 favicon', removedFavicon.status === 404)
}

// 404 与错误体
{
  const r = await fetch(`${BASE}/api/nope`)
  const b = await j(r)
  check('未知接口 404 + errors', r.status === 404 && Array.isArray(b.errors))

  const bad = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{invalid json',
  })
  check('非法 JSON 400', bad.status === 400)
}

// IP 限流：每组使用独立测试 IP，既验证 trust proxy，又避免耗尽真实开发客户端的额度
{
  async function assertRateLimit(label, endpoint, expectedStatus) {
    const testIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`
    let hasHeaders = false
    let passedBeforeLimit = false
    let limited = false
    let hasRetryAfter = false

    for (let i = 0; i < 100; i++) {
      const r = await fetch(`${BASE}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
        body: '{}',
      })
      if (i === 0) {
        hasHeaders = Number(r.headers.get('ratelimit-limit')) > 0 && Number(r.headers.get('ratelimit-remaining')) >= 0
      }
      if (r.status === 429) {
        const body = await j(r)
        limited = Array.isArray(body.errors)
        hasRetryAfter = Number(r.headers.get('retry-after')) >= 1
        break
      }
      passedBeforeLimit = r.status === expectedStatus
    }
    check(`${label}按 X-Forwarded-For 限流并返回 429 / Retry-After`, hasHeaders && passedBeforeLimit && limited && hasRetryAfter)
  }

  await assertRateLimit('小程序登录', '/api/auth/login', 400)
  await assertRateLimit('管理员登录', '/api/admin/auth/login', 400)
  await assertRateLimit('创建订单', '/api/orders', 401)
  await assertRateLimit('图片上传', '/api/uploads/avatar', 401)
}

console.log(`\n${passed}/${total} 通过`)
rmSync(DATA_DIR, { recursive: true, force: true })
process.exit(passed === total ? 0 : 1)
