import type { NextFunction, Request, RequestHandler, Response } from 'express'
import type { OperationChange, OperationJsonValue, OperationResult, OperationScalar } from '@weshop/shared'
import { Prisma } from './generated/prisma/client.js'
import { getDb, inTransaction, isInTransaction } from './database.js'
import { logger } from './logger.js'
import {
  getOperationContext,
  runSystemOperation,
  setOperationEvent,
  type OperationContext,
  type OperationTarget,
} from './operation-context.js'

const EVENTS = new Set([
  'auth.admin_login', 'auth.user_login', 'auth.change_password',
  'product.create', 'product.update', 'product.duplicate', 'product.delete', 'product.change_status',
  'product.batch_change_status', 'product.batch_delete', 'product.adjust_stock', 'product.export',
  'category.create', 'category.update', 'category.reorder', 'category.delete',
  'cart.add', 'cart.update_quantity', 'cart.delete',
  'order.create', 'order.pay', 'order.cancel', 'order.confirm', 'order.ship', 'order.export',
  'shipment.update', 'shipment.refresh',
  'address.create', 'address.update', 'address.set_default', 'address.delete',
  'user.update_profile', 'user.change_status',
  'admin.create', 'admin.update_profile', 'admin.reset_password', 'admin.change_status', 'admin.delete',
  'settings.update', 'settings.update_defaults', 'settings.restore_defaults',
  'shipping_integration.update',
  'resource.upload', 'resource.delete', 'resource.cleanup',
  'operation_log.export',
])

const CHANGE_FIELDS = new Set([
  'status', 'quantity', 'stock', 'price', 'name', 'category', 'is_default', 'username', 'nick_name',
  'enabled', 'cache_seconds', 'avatar_changed', 'description_changed', 'images_count', 'skus_count',
  'site_name', 'site_description', 'site_logo_url', 'site_favicon_url', 'carrier_code', 'track_state', 'sort_order',
  'paid_at', 'shipped_at', 'completed_at', 'cancelled_at',
])

const METADATA_KEYS = new Set([
  'source', 'reason_code', 'noop', 'requested_ids', 'affected_ids', 'changed_fields',
  'requested_count', 'affected_count', 'updated', 'deleted', 'migrated', 'item_count', 'total_quantity',
  'total_amount', 'product_id', 'sku_id', 'order_id', 'user_id', 'shipment_id', 'carrier_code',
  'refreshed', 'cache_hit', 'track_state', 'type', 'size', 'freed_bytes', 'deleted_count', 'failed_count',
  'partial', 'stage', 'row_count', 'filter_module', 'filter_result', 'start_date', 'end_date',
  'stock_change_count', 'cleanup_status',
])

const ERROR_MESSAGES: Record<string, string> = {
  validation_failed: '请求参数不符合要求',
  not_found: '操作对象不存在或不可访问',
  forbidden: '当前账号无权执行此操作',
  invalid_credentials: '登录凭证无效',
  account_disabled: '账号已被禁用',
  invalid_state: '当前状态不允许此操作',
  out_of_stock: '库存不足',
  conflict: '操作与现有数据冲突',
  rate_limited: '操作过于频繁',
  upstream_error: '外部服务暂时不可用',
  internal_error: '服务器内部错误',
  http_4xx: '请求未完成',
}

interface GuardMiddleware {
  <P = unknown, ResBody = unknown, ReqBody = unknown, ReqQuery = unknown, LocalsObj extends Record<string, any> = Record<string, any>>(
    req: Request<P, ResBody, ReqBody, ReqQuery, LocalsObj>,
    res: Response<ResBody, LocalsObj>,
    next: NextFunction
  ): void | Promise<void>
}

export interface AuditTarget {
  type: string
  idParam?: string
}

export interface OperationRecordInput {
  result: OperationResult
  target?: OperationTarget
  changes?: OperationChange[]
  metadata?: Record<string, OperationJsonValue>
  errorCode?: string
}

function eventName(context: OperationContext): string {
  if (!context.module || !context.action) throw new Error('缺少操作日志事件定义')
  const event = `${context.module}.${context.action}`
  if (!EVENTS.has(event)) throw new Error(`未登记的操作日志事件：${event}`)
  return event
}

function scalar(value: OperationScalar, label: string): OperationScalar {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${label} 不能是非有限数字`)
    return value
  }
  if (typeof value === 'string') return value.slice(0, 1000)
  throw new Error(`${label} 只支持标量`)
}

function cleanChanges(changes: OperationChange[] | undefined): OperationChange[] {
  if (!changes) return []
  if (changes.length > 50) throw new Error('操作日志字段变更不能超过 50 项')
  return changes.map((change) => {
    if (!CHANGE_FIELDS.has(change.field)) throw new Error(`操作日志变更字段未加入白名单：${change.field}`)
    return {
      field: change.field,
      before: scalar(change.before, `变更字段 ${change.field}`),
      after: scalar(change.after, `变更字段 ${change.field}`),
    }
  })
}

function cleanMetadata(metadata: Record<string, OperationJsonValue> | undefined): Record<string, OperationJsonValue> {
  if (!metadata) return {}
  const result: Record<string, OperationJsonValue> = {}
  for (const [key, value] of Object.entries(metadata)) {
    if (!METADATA_KEYS.has(key)) throw new Error(`操作日志元数据字段未加入白名单：${key}`)
    if (Array.isArray(value)) {
      if (value.length > 100) throw new Error(`操作日志元数据数组 ${key} 不能超过 100 项`)
      result[key] = value.map((item, index) => {
        if (item !== null && typeof item === 'object') throw new Error(`操作日志元数据 ${key}[${index}] 只支持标量`)
        return scalar(item as OperationScalar, `元数据 ${key}`)
      })
    }
    else {
      if (value !== null && typeof value === 'object') throw new Error(`操作日志元数据 ${key} 只支持标量或标量数组`)
      result[key] = scalar(value as OperationScalar, `元数据 ${key}`)
    }
  }
  if (JSON.stringify(result).length > 32_768) throw new Error('操作日志元数据不能超过 32KB')
  return result
}

function cleanTarget(target: OperationTarget | undefined) {
  if (!target) return { target_type: null, target_id: null, target_name: '' }
  const id = target.id === undefined ? null : String(target.id)
  if (id !== null && (id.length === 0 || id.length > 255)) throw new Error('操作目标 ID 长度必须为 1~255 字符')
  return {
    target_type: target.type.slice(0, 32),
    target_id: id,
    target_name: (target.name ?? '').slice(0, 255),
  }
}

function safeError(errorCode: string | undefined, fallback = 'internal_error') {
  const code = errorCode && ERROR_MESSAGES[errorCode] ? errorCode : fallback
  return { error_code: code, error_message: ERROR_MESSAGES[code]! }
}

async function persistOperation(context: OperationContext, input: OperationRecordInput): Promise<void> {
  eventName(context)
  const target = cleanTarget(input.target ?? context.target)
  const changes = cleanChanges(input.changes)
  const metadata = cleanMetadata(input.metadata)
  const isAdminOrAuth = context.actor.type === 'admin' || context.module === 'auth'
  const error = input.result === 'failure'
    ? safeError(input.errorCode ?? context.errorCode)
    : { error_code: '', error_message: '' }

  await getDb().operationLog.create({
    data: {
      id: context.operationId,
      actor_type: context.actor.type,
      actor_id: context.actor.id === undefined ? null : BigInt(context.actor.id),
      actor_name: (context.actor.name ?? '').slice(0, 255),
      module: context.module!,
      action: context.action!,
      ...target,
      result: input.result,
      request_id: context.requestId,
      http_method: context.requestMethod ?? null,
      route: context.route ?? null,
      ...error,
      changes: changes as unknown as Prisma.InputJsonValue,
      metadata: metadata as Prisma.InputJsonValue,
      ip: isAdminOrAuth ? context.ip ?? null : null,
      user_agent: isAdminOrAuth ? context.userAgent?.slice(0, 512) ?? null : null,
    },
  })
}

/** 数据库事务中的成功日志必须使用 inOperationTransaction，避免提交状态无法判断。 */
export async function recordOperation(input: OperationRecordInput): Promise<void> {
  const context = getOperationContext()
  if (!context) throw new Error('缺少操作日志上下文')
  if (isInTransaction() && !context.inOperationTransaction) {
    throw new Error('事务内操作日志必须使用 inOperationTransaction')
  }
  await persistOperation(context, input)
  if (context.inOperationTransaction) {
    if (input.result !== 'success') throw new Error('事务内只能预写成功操作日志')
    context.successPrepared = true
  }
  else {
    context.finalResult = input.result
    context.state = input.result === 'failure' ? 'rolled_back' : 'committed'
  }
}

/** 不可回滚外部操作使用：审计失败保留真实业务结果，同时留下技术告警。 */
export async function recordOperationBestEffort(input: OperationRecordInput): Promise<boolean> {
  const context = getOperationContext()
  if (!context) return false
  try {
    await recordOperation(input)
    return true
  }
  catch (error) {
    context.finalResult = input.result
    context.state = input.result === 'failure' ? 'rolled_back' : 'committed'
    context.auditFailure = true
    logger.error('操作日志写入失败', {
      request_id: context.requestId,
      operation_id: context.operationId,
      event: `${context.module ?? 'unknown'}.${context.action ?? 'unknown'}`,
      error: error instanceof Error ? error.message : String(error),
    })
    return false
  }
}

export async function inOperationTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const context = getOperationContext()
  if (!context) throw new Error('缺少操作日志事务上下文')
  if (context.inOperationTransaction) return fn()

  context.state = 'pending'
  context.successPrepared = false
  try {
    const result = await inTransaction(async () => {
      context.inOperationTransaction = true
      try {
        return await fn()
      }
      finally {
        context.inOperationTransaction = false
      }
    })
    if (context.successPrepared) {
      context.state = 'committed'
      context.finalResult = 'success'
    }
    else {
      // 事务可能在条件认领失败时不产生任何业务写入，此时允许响应层记录失败。
      context.state = 'rolled_back'
    }
    return result
  }
  catch (error) {
    context.inOperationTransaction = false
    context.successPrepared = false
    context.state = 'rolled_back'
    throw error
  }
}

interface AnonymousBucket {
  count: number
  startedAt: string
  timer: NodeJS.Timeout
}

const anonymousBuckets = new Map<string, AnonymousBucket>()
const ANONYMOUS_WINDOW_MS = 15 * 60 * 1000

function aggregateAnonymousFailure(context: OperationContext, errorCode: string): void {
  const key = `${context.module}:${context.action}:${errorCode}`
  let bucket = anonymousBuckets.get(key)
  if (!bucket) {
    const startedAt = new Date().toISOString()
    const timer = setTimeout(() => {
      const current = anonymousBuckets.get(key)
      if (current) {
        logger.warn('匿名登录失败聚合', {
          event: `${context.module}.${context.action}`,
          error_code: errorCode,
          window_started_at: startedAt,
          count: current.count,
        })
      }
      anonymousBuckets.delete(key)
    }, ANONYMOUS_WINDOW_MS)
    timer.unref()
    bucket = { count: 0, startedAt, timer }
    anonymousBuckets.set(key, bucket)
  }
  bucket.count += 1
  context.finalResult = 'failure'
}

function finishOperation(context: OperationContext, statusCode: number): void {
  if (!context.module || !context.action || context.finalResult || context.state === 'committed') return
  if (statusCode < 400) {
    logger.error('业务操作缺少成功审计', {
      request_id: context.requestId,
      operation_id: context.operationId,
      event: `${context.module}.${context.action}`,
      status: statusCode,
    })
    return
  }

  const errorCode = context.errorCode ?? (statusCode >= 500 ? 'internal_error' : 'http_4xx')
  if (context.actor.type === 'anonymous' && context.module === 'auth') {
    aggregateAnonymousFailure(context, errorCode)
    return
  }

  void persistOperation(context, { result: 'failure', errorCode })
    .then(() => {
      context.finalResult = 'failure'
    })
    .catch((error: unknown) => {
      logger.error('失败操作日志写入失败', {
        request_id: context.requestId,
        operation_id: context.operationId,
        event: `${context.module}.${context.action}`,
        error: error instanceof Error ? error.message : String(error),
      })
    })
}

/** 声明业务事件；成功由领域代码显式写入，响应失败只作为事务外兜底。 */
export function auditRoute(module: string, action: string, target?: AuditTarget): GuardMiddleware {
  if (!EVENTS.has(`${module}.${action}`)) throw new Error(`未登记的操作日志事件：${module}.${action}`)
  const impl: RequestHandler = (req, res, next) => {
    const context = getOperationContext()
    if (!context) return next(new Error('缺少请求操作上下文'))
    const routePath = typeof req.route?.path === 'string' ? req.route.path : ''
    const targetId = target?.idParam
      ? String((req.params as Record<string, unknown>)[target.idParam] ?? '')
      : undefined
    setOperationEvent(module, action, target ? { type: target.type, id: targetId || undefined } : undefined)
    context.route = `${req.baseUrl}${routePath}`
    res.on('finish', () => finishOperation(context, res.statusCode))
    next()
  }
  return impl as GuardMiddleware
}

/** 系统任务复用同一记录接口，但不伪造 HTTP 身份。 */
export async function runAuditedSystemOperation<T>(options: {
  name: string
  module: string
  action: string
  target?: OperationTarget
}, fn: () => Promise<T>): Promise<T> {
  return runSystemOperation(options.name, async () => {
    setOperationEvent(options.module, options.action, options.target)
    const context = getOperationContext()!
    try {
      return await fn()
    }
    catch (error) {
      if (context.state !== 'committed' && !context.finalResult) {
        await recordOperationBestEffort({ result: 'failure', errorCode: 'internal_error' })
      }
      throw error
    }
  })
}
