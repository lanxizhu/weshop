import { existsSync } from 'node:fs'
import path from 'node:path'

const ROOT_ENV_FILE = path.resolve(import.meta.dirname, '../../../.env')

/** 显式加载 monorepo 根目录 .env；已存在的进程环境变量优先，CI 无文件时跳过 */
export function loadRootEnv(envFile = ROOT_ENV_FILE): void {
  if (existsSync(envFile)) process.loadEnvFile(envFile)
}
