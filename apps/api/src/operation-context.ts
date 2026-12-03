import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { RequestHandler } from 'express'
import type { OperationActorType, OperationResult } from '@weshop/shared'

export interface OperationActor {
  type: OperationActorType
  id?: number
  name?: string
}

export interface OperationTarget {
  type: string
  id?: string | number | bigint
  name?: string
}

export interface OperationContext {
  operationId: string
  requestId: string
  actor: OperationActor
  module?: string
  action?: string
  target?: OperationTarget
  requestMethod?: string
  route?: string
  ip?: string
  userAgent?: string
  state: 'pending' | 'committed' | 'rolled_back'
  inOperationTransaction: boolean
  successPrepared: boolean
  finalResult?: OperationResult
  errorCode?: string
  auditFailure?: boolean
}

const storage = new AsyncLocalStorage<OperationContext>()

/** 每个请求使用服务端生成的关联 ID；不把客户端传入值当作可信审计标识。 */
export const operationRequestContext: RequestHandler = (req, res, next) => {
  const requestId = randomUUID()
  const context: OperationContext = {
    operationId: randomUUID(),
    requestId,
    actor: { type: 'anonymous' },
    requestMethod: req.method,
    ip: req.ip,
    userAgent: req.get('user-agent'),
    state: 'pending',
    inOperationTransaction: false,
    successPrepared: false,
  }
  res.locals.requestId = requestId
  res.setHeader('X-Request-ID', requestId)
  storage.run(context, next)
}

export function getOperationContext(): OperationContext | undefined {
  return storage.getStore()
}

export function getOperationId(): string | null {
  return storage.getStore()?.operationId ?? null
}

export function getOperationRequestId(): string | null {
  return storage.getStore()?.requestId ?? null
}

export function setOperationActor(actor: OperationActor): void {
  const context = storage.getStore()
  if (context) context.actor = actor
}

export function setOperationTarget(target: OperationTarget | undefined): void {
  const context = storage.getStore()
  if (context) context.target = target
}

export function setOperationError(errorCode: string): void {
  const context = storage.getStore()
  if (context) context.errorCode = errorCode
}

export function setOperationEvent(module: string, action: string, target?: OperationTarget): void {
  const context = storage.getStore()
  if (!context) return
  context.module = module
  context.action = action
  context.target = target
}

/** 系统任务没有 HTTP 请求，也使用独立关联 ID 和操作 ID。 */
export function runSystemOperation<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const context: OperationContext = {
    operationId: randomUUID(),
    requestId: randomUUID(),
    actor: { type: 'system', name },
    state: 'pending',
    inOperationTransaction: false,
    successPrepared: false,
  }
  return storage.run(context, fn)
}
