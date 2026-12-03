import { AsyncLocalStorage } from 'node:async_hooks'
import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { Prisma, PrismaClient } from './generated/prisma/client.js'
import {
  MYSQL_CONNECTION_LIMIT,
  MYSQL_DATABASE,
  MYSQL_HOST,
  MYSQL_PASSWORD,
  MYSQL_PORT,
  MYSQL_USER,
} from './config.js'

export type EntityId = number | string | bigint
export type DatabaseClient = PrismaClient | Prisma.TransactionClient

export type ApiValue<T> = T extends bigint ? number
  : T extends Date ? string
  : T extends Prisma.Decimal ? number
  : T extends Array<infer Item> ? ApiValue<Item>[]
  : T extends object ? { [Key in keyof T]: ApiValue<T[Key]> }
  : T

function localUtcOffset(): string {
  const minutes = -new Date().getTimezoneOffset()
  const sign = minutes < 0 ? '-' : '+'
  const absolute = Math.abs(minutes)
  return `${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`
}

const adapter = new PrismaMariaDb({
  host: MYSQL_HOST,
  port: MYSQL_PORT,
  database: MYSQL_DATABASE,
  user: MYSQL_USER,
  password: MYSQL_PASSWORD,
  connectionLimit: MYSQL_CONNECTION_LIMIT,
  charset: 'utf8mb4',
  initSql: `SET SESSION time_zone = '${localUtcOffset()}'`,
}, { database: MYSQL_DATABASE })

export const prisma = new PrismaClient({ adapter })
const transactionContext = new AsyncLocalStorage<Prisma.TransactionClient>()

export function getDb(): DatabaseClient {
  return transactionContext.getStore() ?? prisma
}

export function entityId(value: EntityId): bigint {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? BigInt(id) : 0n
}

/** Prisma 的 MySQL 适配器按 UTC 字面量读写 DATETIME，这里保留旧接口的本地时间字符串 */
export function databaseNow(): Date {
  const now = new Date()
  return new Date(Date.UTC(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds(),
  ))
}

function formatDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
}

function serialize(value: unknown): unknown {
  if (typeof value === 'bigint') return Number(value)
  if (value instanceof Date) return formatDateTime(value)
  if (Prisma.Decimal.isDecimal(value)) return value.toNumber()
  if (Array.isArray(value)) return value.map(serialize)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serialize(item)]))
  }
  return value
}

export function toApi<T>(value: T): ApiValue<T> {
  return serialize(value) as ApiValue<T>
}

export function isInTransaction(): boolean {
  return transactionContext.getStore() !== undefined
}

export function inTransaction<T>(fn: () => Promise<T>): Promise<T> {
  if (transactionContext.getStore()) return fn()
  return prisma.$transaction((transaction) => transactionContext.run(transaction, fn))
}

export async function closeDatabase(): Promise<void> {
  await prisma.$disconnect()
}
