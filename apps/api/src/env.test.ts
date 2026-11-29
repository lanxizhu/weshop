import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadRootEnv } from './env.js'

const FILE_VALUE_KEY = 'WESHOP_TEST_ENV_FROM_FILE'
const PARENT_VALUE_KEY = 'WESHOP_TEST_ENV_FROM_PARENT'
const ORIGINAL_FILE_VALUE = process.env[FILE_VALUE_KEY]
const ORIGINAL_PARENT_VALUE = process.env[PARENT_VALUE_KEY]

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

afterEach(() => {
  restoreEnv(FILE_VALUE_KEY, ORIGINAL_FILE_VALUE)
  restoreEnv(PARENT_VALUE_KEY, ORIGINAL_PARENT_VALUE)
})

describe('根目录环境变量加载', () => {
  it('加载指定 .env，且已有进程环境变量优先', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'weshop-env-test-'))
    const envFile = path.join(directory, '.env')
    try {
      writeFileSync(envFile, `${FILE_VALUE_KEY}=from-file\n${PARENT_VALUE_KEY}=from-file\n`)
      process.env[PARENT_VALUE_KEY] = 'from-parent'
      loadRootEnv(envFile)
      expect(process.env[FILE_VALUE_KEY]).toBe('from-file')
      expect(process.env[PARENT_VALUE_KEY]).toBe('from-parent')
    }
    finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('本地或 CI 没有 .env 时不报错', () => {
    expect(() => loadRootEnv(path.join(tmpdir(), 'weshop-env-not-exists', '.env'))).not.toThrow()
  })
})
