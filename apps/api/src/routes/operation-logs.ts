import { Router } from 'express'
import type {
  OperationActorType,
  OperationChange,
  OperationJsonValue,
  OperationLog,
  OperationResult,
  StockLog,
} from '@weshop/shared'
import { getDb, toApi } from '../db.js'
import type { OperationLog as OperationLogRow, Prisma } from '../generated/prisma/client.js'
import { BusinessError } from '../operation-error.js'
import { auditRoute, recordOperation } from '../operation-log.js'
import { escapeCsvCell } from '../utils/csv.js'

// 鉴权由 app.ts 挂载点的 requireAdmin + requireSuperAdmin 统一处理
export const operationLogsRouter = Router()

const ACTOR_TYPES = new Set<OperationActorType>(['admin', 'user', 'system', 'anonymous'])
const RESULTS = new Set<OperationResult>(['success', 'failure', 'partial'])
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

interface ParsedQuery {
  where: Prisma.OperationLogWhereInput
  page: number
  pageSize: number
  module?: string
  result?: OperationResult
  startDate?: string
  endDate?: string
}

function invalid(message: string): never {
  throw new BusinessError(400, 'validation_failed', message)
}

function queryValue(query: Record<string, unknown>, key: string): string | undefined {
  const value = query[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') invalid(`${key} 必须是单个字符串参数`)
  return value
}

function optionalText(
  query: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined {
  const raw = queryValue(query, key)
  if (raw === undefined) return undefined
  const value = raw.trim()
  if (!value) return undefined
  if (value.length > maxLength) invalid(`${key} 不能超过 ${maxLength} 个字符`)
  return value
}

function positiveSafeInteger(raw: string, label: string): number {
  if (!/^[1-9]\d*$/.test(raw)) invalid(`${label} 必须是正安全整数`)
  const value = Number(raw)
  if (!Number.isSafeInteger(value)) invalid(`${label} 必须是正安全整数`)
  return value
}

/** 按数据库本地日期的 UTC 字面量构造日界，避免运行环境 TZ 影响筛选。 */
function databaseDateBoundary(value: string, label: string): Date {
  const match = DATE_PATTERN.exec(value)
  if (!match) invalid(`${label} 必须使用 YYYY-MM-DD 格式`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const timestamp = Date.UTC(year, month - 1, day)
  const date = new Date(timestamp)
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) {
    invalid(`${label} 不是有效日期`)
  }
  return date
}

function nextDatabaseDate(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1))
}

function parseQuery(query: Record<string, unknown>, paginated: boolean): ParsedQuery {
  const where: Prisma.OperationLogWhereInput = {}
  const page = paginated && query.page !== undefined
    ? positiveSafeInteger(queryValue(query, 'page')!, 'page')
    : 1
  const pageSize = paginated && query.pageSize !== undefined
    ? positiveSafeInteger(queryValue(query, 'pageSize')!, 'pageSize')
    : 20
  if (pageSize > 50) invalid('pageSize 不能超过 50')
  if (!Number.isSafeInteger((page - 1) * pageSize)) invalid('分页范围超出安全整数上限')

  const actorType = optionalText(query, 'actorType', 16)
  if (actorType && !ACTOR_TYPES.has(actorType as OperationActorType)) invalid('actorType 枚举值不合法')
  if (actorType) where.actor_type = actorType

  const actorId = queryValue(query, 'actorId')
  if (actorId !== undefined) where.actor_id = BigInt(positiveSafeInteger(actorId, 'actorId'))

  const module = optionalText(query, 'module', 32)
  const action = optionalText(query, 'action', 64)
  const result = optionalText(query, 'result', 16)
  const targetType = optionalText(query, 'targetType', 32)
  const targetId = optionalText(query, 'targetId', 255)
  const requestId = optionalText(query, 'requestId', 36)
  if (module) where.module = module
  if (action) where.action = action
  if (result && !RESULTS.has(result as OperationResult)) invalid('result 枚举值不合法')
  if (result) where.result = result
  if (targetType) where.target_type = targetType
  if (targetId) where.target_id = targetId
  if (requestId) where.request_id = requestId

  const startDate = optionalText(query, 'startDate', 10)
  const endDate = optionalText(query, 'endDate', 10)
  const createdAt: Prisma.DateTimeFilter = {}
  if (startDate) createdAt.gte = databaseDateBoundary(startDate, 'startDate')
  if (endDate) createdAt.lt = nextDatabaseDate(databaseDateBoundary(endDate, 'endDate'))
  if (createdAt.gte && createdAt.lt && createdAt.gte >= createdAt.lt) {
    invalid('startDate 不能晚于 endDate')
  }
  if (startDate || endDate) where.created_at = createdAt

  const keyword = optionalText(query, 'keyword', 100)
  if (keyword) {
    where.OR = [
      { actor_name: { contains: keyword } },
      { target_name: { contains: keyword } },
      { module: { contains: keyword } },
      { action: { contains: keyword } },
      { request_id: { contains: keyword } },
    ]
  }

  return {
    where,
    page,
    pageSize,
    ...(module ? { module } : {}),
    ...(result ? { result: result as OperationResult } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
  }
}

function serializeLog(row: OperationLogRow): OperationLog {
  const log = toApi(row)
  return {
    ...log,
    actor_type: row.actor_type as OperationActorType,
    result: row.result as OperationResult,
    changes: Array.isArray(row.changes) ? row.changes as unknown as OperationChange[] : [],
    metadata: row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? row.metadata as Record<string, OperationJsonValue>
      : {},
  } as OperationLog
}

function exportMetadata(filters: ParsedQuery, rowCount: number): Record<string, OperationJsonValue> {
  return {
    row_count: rowCount,
    ...(filters.module ? { filter_module: filters.module } : {}),
    ...(filters.result ? { filter_result: filters.result } : {}),
    ...(filters.startDate ? { start_date: filters.startDate } : {}),
    ...(filters.endDate ? { end_date: filters.endDate } : {}),
  }
}

/** 操作日志列表：结构化筛选、受保护关键词搜索与服务端分页。 */
operationLogsRouter.get('/', async (req, res) => {
  const { where, page, pageSize } = parseQuery(req.query, true)
  const [total, rows] = await Promise.all([
    getDb().operationLog.count({ where }),
    getDb().operationLog.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
  ])
  res.json({ logs: rows.map(serializeLog), total, page, pageSize })
})

/** 导出当前筛选条件下最多 5000 条日志；敏感关键词和完整查询串不会进入导出审计。 */
operationLogsRouter.get('/export.csv', auditRoute('operation_log', 'export'), async (req, res) => {
  const filters = parseQuery(req.query, false)
  const rows = (await getDb().operationLog.findMany({
    where: filters.where,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: 5000,
  })).map(serializeLog)
  const header = 'ID,时间,操作者类型,操作者ID,操作者快照,模块,动作,结果,对象类型,对象ID,对象快照,请求ID,HTTP方法,路由模板,错误码,安全错误原因,字段变更,业务摘要'
  const lines = rows.map(log => [
    log.id,
    log.created_at,
    log.actor_type,
    log.actor_id,
    log.actor_name,
    log.module,
    log.action,
    log.result,
    log.target_type,
    log.target_id,
    log.target_name,
    log.request_id,
    log.http_method,
    log.route,
    log.error_code,
    log.error_message,
    JSON.stringify(log.changes),
    JSON.stringify(log.metadata),
  ].map(escapeCsvCell).join(','))
  const csv = `\uFEFF${header}\n${lines.join('\n')}\n`

  await recordOperation({
    result: 'success',
    metadata: exportMetadata(filters, rows.length),
  })
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', 'attachment; filename="operation-logs.csv"')
  res.send(csv)
})

/** 日志详情与同一 operation_id 的全部关联库存流水，不使用商品维度的截断查询。 */
operationLogsRouter.get('/:id', async (req, res) => {
  const id = req.params.id
  if (!UUID_PATTERN.test(id)) return res.status(404).json({ errors: ['操作日志不存在'] })
  const row = await getDb().operationLog.findUnique({ where: { id } })
  if (!row) return res.status(404).json({ errors: ['操作日志不存在'] })
  const stockLogs = await getDb().stockLog.findMany({
    where: { operation_id: row.id },
    orderBy: { id: 'asc' },
  })
  res.json({ log: serializeLog(row), stockLogs: toApi(stockLogs) as StockLog[] })
})
