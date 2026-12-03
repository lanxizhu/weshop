import { EventEmitter } from 'node:events'
import type { Request, Response } from 'express'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  active: false,
  failCommit: false,
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
}))

vi.mock('./database.js', () => ({
  getDb: () => ({ operationLog: { create: mocks.create } }),
  isInTransaction: () => mocks.active,
  inTransaction: async (fn: () => Promise<unknown>) => {
    mocks.active = true
    try {
      const result = await fn()
      if (mocks.failCommit) throw new Error('commit failed')
      return result
    }
    finally {
      mocks.active = false
    }
  },
}))

vi.mock('./logger.js', () => ({
  logger: { error: mocks.loggerError, warn: mocks.loggerWarn },
}))

import {
  auditRoute,
  inOperationTransaction,
  recordOperation,
  recordOperationBestEffort,
} from './operation-log.js'
import {
  getOperationContext,
  operationRequestContext,
  runSystemOperation,
  setOperationActor,
  setOperationError,
  setOperationEvent,
} from './operation-context.js'
import type { OperationContext } from './operation-context.js'

function inContext<T>(module: string, action: string, fn: () => Promise<T>): Promise<T> {
  return runSystemOperation('test', async () => {
    setOperationEvent(module, action)
    setOperationActor({ type: 'admin', id: 7, name: '测试管理员' })
    return fn()
  })
}

beforeEach(() => {
  mocks.create.mockReset()
  mocks.create.mockResolvedValue({})
  mocks.loggerError.mockReset()
  mocks.loggerWarn.mockReset()
  mocks.active = false
  mocks.failCommit = false
})

describe('操作日志白名单与快照', () => {
  it('保存结构化操作者、目标、前后值和元数据', async () => {
    await inContext('product', 'update', async () => {
      const context = getOperationContext()!
      context.ip = '127.0.0.1'
      context.userAgent = 'vitest'
      await recordOperation({
        result: 'success',
        target: { type: 'product', id: 12n, name: '无线耳机' },
        changes: [{ field: 'status', before: 'off', after: 'on' }],
        metadata: { product_id: 12, changed_fields: ['status'], noop: false },
      })
    })

    expect(mocks.create).toHaveBeenCalledTimes(1)
    const data = mocks.create.mock.calls[0]![0].data
    expect(data).toMatchObject({
      actor_type: 'admin',
      actor_id: 7n,
      actor_name: '测试管理员',
      module: 'product',
      action: 'update',
      target_type: 'product',
      target_id: '12',
      target_name: '无线耳机',
      result: 'success',
      error_code: '',
      ip: '127.0.0.1',
      user_agent: 'vitest',
    })
    expect(data.changes).toEqual([{ field: 'status', before: 'off', after: 'on' }])
    expect(data.metadata).toEqual({ product_id: 12, changed_fields: ['status'], noop: false })
  })

  it('拒绝未加入白名单的元数据和嵌套对象', async () => {
    await expect(inContext('product', 'update', () => recordOperation({
      result: 'success',
      metadata: { password: 'secret' } as never,
    }))).rejects.toThrow('未加入白名单')
    await expect(inContext('product', 'update', () => recordOperation({
      result: 'success',
      metadata: { source: { raw: 'request-body' } } as never,
    }))).rejects.toThrow('只支持标量')
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('完整接受长资源标识并拒绝超过数据库上限的标识', async () => {
    const objectName = `${'a'.repeat(200)}.avif`
    await inContext('resource', 'delete', () => recordOperation({
      result: 'success',
      target: { type: 'resource', id: `product/${objectName}`, name: objectName },
    }))
    expect(mocks.create.mock.calls[0]![0].data.target_id).toBe(`product/${objectName}`)

    await expect(inContext('resource', 'delete', () => recordOperation({
      result: 'success',
      target: { type: 'resource', id: 'x'.repeat(256) },
    }))).rejects.toThrow('1~255')
  })

  it('失败日志使用固定安全文案而不是动态异常', async () => {
    await inContext('order', 'create', () => recordOperation({
      result: 'failure',
      errorCode: 'out_of_stock',
    }))
    const data = mocks.create.mock.calls[0]![0].data
    expect(data.error_code).toBe('out_of_stock')
    expect(data.error_message).toBe('库存不足')
    expect(JSON.stringify(data, (_key, value: unknown) => typeof value === 'bigint' ? String(value) : value)).not.toContain('commit failed')
  })
})

describe('操作日志事务状态', () => {
  it('成功记录只在事务完成后进入 committed', async () => {
    let context: OperationContext | undefined
    await inContext('cart', 'update_quantity', async () => {
      context = getOperationContext()
      await inOperationTransaction(() => recordOperation({
        result: 'success',
        changes: [{ field: 'quantity', before: 1, after: 2 }],
      }))
      expect(context).toMatchObject({ state: 'committed', finalResult: 'success' })
    })
    expect(context).toMatchObject({ state: 'committed', finalResult: 'success' })
  })

  it('提交失败后清除成功预备状态并进入 rolled_back', async () => {
    mocks.failCommit = true
    let context: OperationContext | undefined
    await expect(inContext('cart', 'update_quantity', async () => {
      context = getOperationContext()
      await inOperationTransaction(() => recordOperation({ result: 'success' }))
    })).rejects.toThrow('commit failed')
    expect(context).toMatchObject({ state: 'rolled_back', successPrepared: false })
    expect(context?.finalResult).toBeUndefined()
  })

  it('拒绝在普通事务里绕过操作事务包装器', async () => {
    await expect(inContext('product', 'delete', async () => {
      const { inTransaction } = await import('./database.js')
      await inTransaction(() => recordOperation({ result: 'success' }))
    })).rejects.toThrow('必须使用 inOperationTransaction')
  })

  it('外部操作审计失败保留业务成功状态并写技术告警', async () => {
    mocks.create.mockRejectedValueOnce(new Error('database unavailable'))
    let context: OperationContext | undefined
    await inContext('resource', 'upload', async () => {
      context = getOperationContext()
      await expect(recordOperationBestEffort({
        result: 'success',
        metadata: { stage: 'object_written', size: 100 },
      })).resolves.toBe(false)
    })
    expect(context).toMatchObject({ state: 'committed', finalResult: 'success', auditFailure: true })
    expect(mocks.loggerError).toHaveBeenCalledWith('操作日志写入失败', expect.objectContaining({
      event: 'resource.upload',
      error: 'database unavailable',
    }))
  })

  it('匿名登录失败只聚合到技术安全日志，不逐条写 MySQL', () => {
    vi.useFakeTimers()
    try {
      const req = {
        method: 'POST',
        baseUrl: '/api/admin/auth',
        route: { path: '/login' },
        params: {},
        ip: '127.0.0.1',
        get: () => 'vitest',
      } as unknown as Request
      const emitter = new EventEmitter()
      const res = Object.assign(emitter, {
        locals: {},
        statusCode: 401,
        setHeader: vi.fn(),
      }) as unknown as Response

      operationRequestContext(req, res, () => {
        auditRoute('auth', 'admin_login')(req, res, () => {
          setOperationError('invalid_credentials')
          res.emit('finish')
        })
      })

      expect(mocks.create).not.toHaveBeenCalled()
      vi.advanceTimersByTime(15 * 60 * 1000)
      expect(mocks.loggerWarn).toHaveBeenCalledWith('匿名登录失败聚合', expect.objectContaining({
        event: 'auth.admin_login',
        error_code: 'invalid_credentials',
        count: 1,
      }))
    }
    finally {
      vi.useRealTimers()
    }
  })
})
