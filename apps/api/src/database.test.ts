import { describe, expect, it } from 'vitest'
import { entityId, toApi } from './database.js'
import { Prisma } from './generated/prisma/client.js'

describe('Prisma 数据边界', () => {
  it('把数据库 bigint、decimal 和 datetime 转为既有 API 格式', () => {
    expect(toApi({
      id: 42n,
      price: new Prisma.Decimal('12.30'),
      created_at: new Date('2026-11-25T08:30:00.000Z'),
      nullable: null,
    })).toEqual({
      id: 42,
      price: 12.3,
      created_at: '2026-11-25 08:30:00',
      nullable: null,
    })
  })

  it('非法或超出安全整数范围的实体 id 不会命中数据库记录', () => {
    expect(entityId('42')).toBe(42n)
    expect(entityId('abc')).toBe(0n)
    expect(entityId('-1')).toBe(0n)
    expect(entityId('9007199254740992')).toBe(0n)
  })
})
