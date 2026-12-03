import { Router } from 'express'
import type { OperationChange, SystemSettings } from '@weshop/shared'
import { DEFAULT_SYSTEM_SETTINGS } from '@weshop/shared'
import { requireAdmin } from '../auth.js'
import { databaseNow, getDb } from '../db.js'
import { setOperationError } from '../operation-context.js'
import { auditRoute, inOperationTransaction, recordOperation } from '../operation-log.js'
import { validateSystemSettings } from '../validate.js'

const SETTING_KEYS = Object.keys(DEFAULT_SYSTEM_SETTINGS) as Array<keyof SystemSettings>
type SettingsTable = 'system_settings' | 'system_setting_defaults'

async function readSettings(table: SettingsTable): Promise<SystemSettings> {
  const settings = { ...DEFAULT_SYSTEM_SETTINGS }
  const where = { key: { in: [...SETTING_KEYS] } }
  const rows = table === 'system_settings'
    ? await getDb().systemSetting.findMany({ where })
    : await getDb().systemSettingDefault.findMany({ where })
  const stored = new Map(rows.map((row) => [row.key as keyof SystemSettings, row.value]))
  for (const key of SETTING_KEYS) settings[key] = stored.get(key) ?? settings[key]
  return settings
}

/** 调用方必须位于 inOperationTransaction 中，确保设置与成功日志一起提交 */
async function writeSettings(table: SettingsTable, settings: SystemSettings): Promise<void> {
  for (const key of SETTING_KEYS) {
    const data = { value: settings[key], updated_at: databaseNow() }
    if (table === 'system_settings') {
      await getDb().systemSetting.upsert({
        where: { key },
        create: { key, value: settings[key] },
        update: data,
      })
    }
    else {
      await getDb().systemSettingDefault.upsert({
        where: { key },
        create: { key, value: settings[key] },
        update: data,
      })
    }
  }
}

function settingChanges(before: SystemSettings, after: SystemSettings): OperationChange[] {
  const changes: OperationChange[] = []
  for (const key of SETTING_KEYS) {
    if (before[key] === after[key]) continue
    // 操作日志只接受已登记的字段；其余设置通过 changed_fields 记录字段名
    if (key === 'site_name' || key === 'site_logo_url' || key === 'site_favicon_url') {
      changes.push({ field: key, before: before[key], after: after[key] })
    }
    else if (key === 'site_description') {
      changes.push({ field: 'description_changed', before: false, after: true })
    }
  }
  return changes
}

function changedSettingKeys(before: SystemSettings, after: SystemSettings): string[] {
  return SETTING_KEYS.filter(key => before[key] !== after[key])
}

async function saveSettings(
  table: SettingsTable,
  settings: SystemSettings,
  target: { id: string, name: string },
): Promise<SystemSettings> {
  return inOperationTransaction(async () => {
    // update 读取当前设置，update_defaults 读取默认快照，二者不能交换前值来源
    const before = await readSettings(table)
    await writeSettings(table, settings)
    const after = await readSettings(table)
    const changedFields = changedSettingKeys(before, after)
    await recordOperation({
      result: 'success',
      target: { type: 'settings', ...target },
      changes: settingChanges(before, after),
      metadata: { changed_fields: changedFields, noop: changedFields.length === 0 },
    })
    return after
  })
}

export const settingsRouter = Router()

/** 公开读取站点品牌信息，供登录页、小程序等客户端使用 */
settingsRouter.get('/', async (_req, res) => {
  res.json({ settings: await readSettings('system_settings') })
})

/** 读取默认配置快照；尚未设置时回退到代码内置配置 */
settingsRouter.get('/defaults', requireAdmin, async (_req, res) => {
  res.json({ defaults: await readSettings('system_setting_defaults') })
})

/** 全量更新当前系统设置，仅管理员可操作 */
settingsRouter.put(
  '/',
  requireAdmin,
  auditRoute('settings', 'update', { type: 'settings' }),
  async (req, res) => {
    const result = validateSystemSettings(req.body)
    if (result.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: result.errors })
    }

    const settings = await saveSettings('system_settings', result.value, { id: 'current', name: '当前系统设置' })
    res.json({ settings })
  },
)

/** 把请求中的已保存配置写入默认快照，不修改当前设置 */
settingsRouter.put(
  '/defaults',
  requireAdmin,
  auditRoute('settings', 'update_defaults', { type: 'settings' }),
  async (req, res) => {
    const result = validateSystemSettings(req.body)
    if (result.errors) {
      setOperationError('validation_failed')
      return res.status(400).json({ errors: result.errors })
    }

    const defaults = await saveSettings(
      'system_setting_defaults',
      result.value,
      { id: 'defaults', name: '默认系统设置快照' },
    )
    res.json({ defaults })
  },
)

/** 用最近的默认快照覆盖当前设置；从未保存快照时恢复内置配置 */
settingsRouter.post(
  '/restore-defaults',
  requireAdmin,
  auditRoute('settings', 'restore_defaults', { type: 'settings' }),
  async (_req, res) => {
    const settings = await inOperationTransaction(async () => {
      // 恢复事件的前值来自当前设置，变更来源才是默认快照
      const before = await readSettings('system_settings')
      const defaults = await readSettings('system_setting_defaults')
      await writeSettings('system_settings', defaults)
      const after = await readSettings('system_settings')
      const changedFields = changedSettingKeys(before, after)
      await recordOperation({
        result: 'success',
        target: { type: 'settings', id: 'current', name: '当前系统设置' },
        changes: settingChanges(before, after),
        metadata: { changed_fields: changedFields, noop: changedFields.length === 0 },
      })
      return after
    })
    res.json({ settings })
  },
)
