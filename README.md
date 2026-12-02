# weshop

电商示例项目：React 管理后台 + 微信小程序 C 端 + Express/Prisma/MySQL API，pnpm monorepo 组织。

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `apps/web` | 管理后台（React 19 + TanStack Router + Vite 7 + Tailwind + shadcn 风格组件），dev 端口 7100，`/api`、`/uploads` 代理到 7101 |
| `apps/api` | 后端 API（Express 5 + tsx 直跑 TS，Prisma ORM 访问 MySQL，MinIO 分桶存储图片），默认端口 7101 |
| `apps/miniprogram` | 微信小程序 C 端（Taro 4.3 + React 18），产物为微信小程序 |
| `apps/server` | Kotlin Ktor 演示服务（仅 `/health`），docker compose `--profile ktor` 才启动 |
| `packages/shared` | 前后端共享 TS 类型包（`@weshop/shared`，纯源码 workspace 包，无构建） |
| `packages/eslint-config` | 共享 ESLint 配置（`@weshop/eslint-config`） |
| `scripts/` | 工程脚本：dev 启动器、MySQL API 冒烟测试（见下文「测试与检查」） |

## 环境要求

- Node.js 版本见 `.nvmrc`（当前 v24.20.0）
- pnpm 12（`packageManager` 字段已钉死 `pnpm@12.11.2`），建议 `corepack enable` 让包管理器自动对齐
- 本地开发需要 MySQL 8.0+ 和 MinIO；标准 Compose 部署使用 MySQL 8.4，并提供分桶 MinIO 服务

## 快速开始

先创建空的 MySQL 数据库并启动 MinIO，再配置连接并启动：

```bash
pnpm install
API_MYSQL_HOST=127.0.0.1 \
API_MYSQL_PORT=3306 \
API_MYSQL_DATABASE=weshop \
API_MYSQL_USER=weshop \
API_MYSQL_PASSWORD='替换为数据库密码' \
pnpm seed

API_MYSQL_HOST=127.0.0.1 \
API_MYSQL_PORT=3306 \
API_MYSQL_DATABASE=weshop \
API_MYSQL_USER=weshop \
API_MYSQL_PASSWORD='替换为数据库密码' \
API_MINIO_ENDPOINT=127.0.0.1 \
API_MINIO_PORT=9000 \
API_MINIO_ACCESS_KEY='替换为 MinIO Access Key' \
API_MINIO_SECRET_KEY='替换为 MinIO Secret Key' \
pnpm dev
```

`pnpm seed` 可选，用于显式写入演示数据；API 启动前会通过 Prisma 应用 MySQL 表结构迁移，不会自动写入商品。生产环境请跳过种子命令。
打开 <http://localhost:7100> 即是管理后台，默认管理员账号 `admin` / `admin123`（生产必改，见文末）。
也可以单独启动：`pnpm dev:api`、`pnpm dev:web`。

根目录 `.env` 由 Docker Compose、Prisma CLI 和本地 API/种子脚本统一读取；本地通过 `apps/api/src/env.ts` 使用 Node 24 的 `process.loadEnvFile()` 显式加载。已存在的 shell / CI 环境变量优先于 `.env`，也可用上面的命令按次覆盖。本地和生产均只使用 MySQL，不再读取 `apps/api/server/data.db`。

小程序端：

```bash
pnpm dev:mp     # taro build --type weapp --watch
```

然后用微信开发者工具导入 `apps/miniprogram`（`project.config.json` 里目前是 `touristappid` 测试号）。
开发态 API 地址在 `apps/miniprogram/config/dev.ts` 的 `API_BASE`，按需改成本机局域网 IP + 7101 端口。
未配置微信凭证时，小程序登录走 Mock 模式（openid = `dev_<code>`），不影响本地联调。

## 环境变量

复制 `.env.example` 为 `.env` 后按需修改（docker compose 会自动读取根目录 `.env`）：

| 变量 | 说明 |
| --- | --- |
| `API_MYSQL_HOST` / `API_MYSQL_PORT` | MySQL 地址与端口；开发默认 `127.0.0.1:3306`，Compose 默认 `mysql:3306` |
| `API_MYSQL_DATABASE` / `API_MYSQL_USER` | MySQL 数据库名与账号，默认均为 `weshop` |
| `API_MYSQL_PASSWORD` | MySQL 密码，生产必填 |
| `API_MYSQL_CONNECTION_LIMIT` | MySQL 连接池上限，默认 `10` |
| `MYSQL_ROOT_PASSWORD` | Compose 内置 MySQL 的 root 密码，首次初始化必填 |
| `API_MINIO_ENDPOINT` / `API_MINIO_PORT` / `API_MINIO_USE_SSL` | MinIO 连接地址；开发默认 `127.0.0.1:9000`，Compose 默认 `minio:9000` |
| `API_MINIO_ACCESS_KEY` / `API_MINIO_SECRET_KEY` | MinIO 访问凭证，所有环境都必须配置，不会返回给前端或写入日志 |
| `API_MINIO_BUCKET_PREFIX` | 桶名前缀，默认 `weshop`，实际桶为 `*-avatars`、`*-products`、`*-settings` |
| `API_UPLOAD_ORPHAN_MIN_AGE_SECONDS` | 未引用对象清理宽限期，默认 `86400` 秒；每批删除前还会重新检查数据库引用 |
| `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` | Compose 内置 MinIO 管理凭证；API 专用凭证留空时 Compose 复用这两项 |
| `MINIO_PORT` / `MINIO_CONSOLE_PORT` | MinIO API/控制台仅绑定宿主机回环地址的端口，默认 `9000` / `9001` |
| `API_TOKEN_SECRET` | 登录令牌签名密钥，**生产必改** |
| `API_ADMIN_USERNAME` / `API_ADMIN_PASSWORD` | 初始管理员账号，仅在首次启动（admins 表为空）时写入，**生产必改** |
| `WX_APPID` / `WX_SECRET` | 微信小程序登录凭证；不配置则登录走 Mock 模式 |
| `KUAIDI100_CUSTOMER` / `KUAIDI100_KEY` | 可选快递100实时轨迹凭证；只由服务端读取，后台“快递对接”页启用后生效 |
| `API_TRUST_PROXY` | Express 信任的反向代理层数或地址，默认 `1`；API 直连且不经过代理时设为 `0` |
| `API_ORDER_TIMEOUT_SECONDS` | 待支付订单自动关闭时限，默认 `900` 秒 |
| `API_ORDER_SWEEP_INTERVAL_SECONDS` | 超时订单扫描周期，默认 `30` 秒 |
| `API_LOG_MAX_BYTES` / `API_LOG_MAX_FILES` | API 日志单个文件大小上限与保留文件数，默认 `5242880` 字节 / `5` 个 |
| `WEB_PORT` / `KTOR_PORT` | docker compose 宿主机端口映射 |
| `VITE_API_BASE_URL` | Web Axios 请求根路径，默认 `/api` |
| `VITE_API_PROXY_TARGET` | Vite 开发服务器 `/api`、`/uploads` 代理目标，默认 `http://localhost:7101` |

`VITE_` 变量会进入客户端构建，不能存放密钥。
登录、创建订单、上传和轨迹刷新接口按客户端 IP 做进程内固定窗口限流，超限返回 429 与 `Retry-After`；多实例部署时应改用共享限流存储。
待支付订单超时后由 API 自动取消并回补库存；上传图片同时校验声明 MIME 与实际文件头，伪造或损坏内容会被拒绝并删除。
头像、商品/规格图和站点 Logo/favicon 分别存入私有 MinIO 桶，数据库保存 `/uploads/avatar/...`、`/uploads/product/...` 或 `/uploads/settings/...`。客户端仍通过同源 URL 读取，由 API 流式代理 MinIO，不公开桶或凭证；商品删除和孤儿清理直接操作对应对象，并保留订单快照及设置引用；孤儿对象默认保留 24 小时，每批删除前重新检查引用，避免清掉刚上传但尚未保存的图片。
后台「系统 → 资源管理」提供三桶资源预览、筛选、分页、引用来源和占用统计。管理员可单个删除未使用资源，API 会在删除前复核全部引用，使用中返回 409；批量清理只处理超过宽限期的无引用对象。MinIO 生命周期只能按对象年龄等规则过期，无法判断业务引用，本项目不执行定时自动清理，资源清理由管理员在该页面手动触发。
快递100轨迹按单号缓存，严格遵循官方至少 30 分钟的查询间隔；仅管理员或买家主动刷新时调用，不做后台轮询。修正运单会清空旧轨迹，真实账号权限与配额仍需使用有效运单独联调。
API 日志按大小轮转并限制保留文件数；请求日志保留查询参数名但隐藏参数值，避免收货人等敏感信息进入日志。

**重要**：docker compose 中 `API_TOKEN_SECRET` / `API_ADMIN_PASSWORD` / MySQL 密码 / MinIO 管理密码均无兜底默认值，必须显式配置，否则容器无法启动。
生产部署时，API 在 `NODE_ENV=production` 下会对空 MySQL 密码、默认密钥、默认管理员密码、空微信凭证或缺失 MinIO 配置 fail-fast 拒绝启动。

## Prisma 数据层

- `apps/api/prisma/schema.prisma` 定义 13 张表、字段映射、关系与索引；生成的 Client 位于 `apps/api/src/generated`，不提交 Git。
- `pnpm --filter api db:generate` 重新生成 Client；`pnpm install` 也会自动生成。Prisma 7 不自动读取 `.env`，因此 `prisma.config.ts` 与 API 配置入口都显式调用同一个根目录环境加载器。
- `pnpm --filter api db:migrate` 执行 `prisma migrate deploy`，`dev`、`start` 和 `seed` 命令已自动调用。
- 从 Prisma 改造前的旧版 WeShop 数据库首次升级时，备份后执行一次基线标记，再正常启动：

  ```bash
  pnpm --filter api exec prisma migrate resolve --applied 20261125000000_init
  pnpm --filter api db:migrate
  ```

  该基线命令只用于已有完整旧表结构的数据库，**不要对空库执行**。
- 业务查询使用 Prisma Client；复杂统计聚合使用参数化 `$queryRaw`。运行代码不再依赖 `mysql2`，它仅供集成测试创建、清理临时数据库和安装回滚测试触发器。

## 测试与检查

- `pnpm test` — 先运行 API、小程序与 Web Vitest 单测，再使用已有 MySQL / MinIO 创建独立临时数据库和三个测试桶，在临时端口 7821 启动 API，验证空库、显式 `pnpm seed`、鉴权、商品/分类 CRUD、订单全生命周期与超时关单、越权、CSV 安全、分桶上传与清理、旧图片迁移幂等、限流和事务回滚，结束后删除临时数据库及测试桶。
- MySQL 测试通过 `API_MYSQL_HOST` / `API_MYSQL_PORT` / `API_MYSQL_USER` / `API_MYSQL_PASSWORD` 连接，账号需有建库、删库和触发器权限；MinIO 通过 `API_MINIO_*` 连接，账号需有建桶和对象读写权限。测试使用随机独立资源名，不会读取或清空业务数据库及业务桶。
- `pnpm smoke` — 直接对已在运行的服务跑同一份冒烟（默认 `http://localhost:7101`，可用 `SMOKE_BASE` 环境变量覆盖），会写数据，禁止对生产运行。
- `pnpm lint` — 所有包 ESLint。
- `pnpm typecheck` — api + miniprogram 类型检查（web 的类型检查含在 `pnpm build:web` 内）。

CI（`.github/workflows/ci.yml`）在 push 到 main 与 PR 时依次执行：生产依赖审计 → lint → 类型检查 → Web/小程序构建 → MySQL + MinIO 测试。

## 构建与部署

完整的服务器部署、HTTPS、镜像打包、更新回滚与备份恢复流程见 [DEPLOYMENT.md](DEPLOYMENT.md)。

- `pnpm build:web` — 构建管理后台，产物在 `apps/web/dist`；同时生成 hidden sourcemap（`.js.map`，业务 JS 不附加 `sourceMappingURL` 引用）。
- `docker compose up -d --build` — 启动 web（宿主机 8080）+ api + MySQL 8.4 + MinIO；MySQL 持久化在 `mysql-data`，三个图片桶持久化在 `minio-data`。API 使用多阶段镜像和 `pnpm deploy --prod`，运行镜像不包含 ESLint、Vitest 等开发依赖，也不再挂载上传目录。
- `pnpm docker:restart` — 重启现有 web + api + MySQL + MinIO 容器，不重新构建镜像，也不会应用新代码或新的 Compose 配置；追加服务名可只重启指定服务。
- `pnpm docker:redeploy` — 校验 Compose 配置，重新构建镜像并强制重建服务，保留命名卷。
- Ktor 演示服务：`docker compose --profile ktor up -d --build`（`apps/server` 仅作健康检查演示，宿主机 8081）。
- 小程序发布：`pnpm --filter miniprogram build:weapp` 后用微信开发者工具上传。发布前把 `apps/miniprogram/project.config.json` 的 `appid` 换成正式 appid，并把 `apps/miniprogram/config/prod.ts` 的 `API_BASE` 改成生产 API 域名（必须为 HTTPS 且在微信公众平台配置合法域名）。

## 默认管理员与安全提醒

初始管理员 `admin` / `admin123` 的默认值在 `apps/api/src/config.ts`（`API_ADMIN_USERNAME` / `API_ADMIN_PASSWORD`），仅在 admins 表为空时创建，并自动获得主管理员权限。生产环境务必通过环境变量覆盖默认口令；已初始化的库修改环境变量不会更新已有账号，请登录主账号后及时修改密码。

主管理员可在「系统设置 → 后台用户」新增普通后台账号、编辑登录名称/昵称/头像、重置密码、启禁用或删除账号。主管理员登录名固定，自身不可禁用或删除；当前账号区域会同步展示最新昵称和头像。该菜单和 `/api/admin/users/**` 接口都仅对主管理员开放，普通后台账号可使用其他管理功能，但不能查看或管理后台登录账号。「用户管理」页也可修改小程序用户的昵称和头像，但不会改变 `openid`、地址或订单关联。
