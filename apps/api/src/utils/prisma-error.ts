/** 识别 Prisma 唯一约束冲突，避免把数据库错误细节直接暴露给客户端 */
export function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error as { code?: unknown }).code === 'P2002'
}
