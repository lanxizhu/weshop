import { defineConfig } from 'prisma/config'
import { loadRootEnv } from './src/env.js'

loadRootEnv()

const host = process.env.API_MYSQL_HOST ?? '127.0.0.1'
const port = process.env.API_MYSQL_PORT ?? '3306'
const database = process.env.API_MYSQL_DATABASE ?? 'weshop'
const user = process.env.API_MYSQL_USER ?? 'weshop'
const password = process.env.API_MYSQL_PASSWORD ?? ''
const url = `mysql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(database)}`

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url },
})
