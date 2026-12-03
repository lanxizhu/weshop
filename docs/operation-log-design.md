# WeShop 服务端操作日志设计

> 状态：设计稿，尚未实施  
> 排查日期：2026-12-03  
> 范围：主 API、Web 管理后台；小程序无需为了记录日志而新增客户端上报接口

## 1. 目标与边界

### 目标

建立一套以 MySQL 为事实源的操作审计，回答：

- 谁在什么时间执行了什么操作
- 操作者来自管理员、买家用户、系统任务还是匿名登录尝试
- 操作对象是什么，目标后来被改名或删除后仍能读懂历史
- 操作成功还是被拒绝，对应哪个请求和安全的原因码
- 关键字段从什么值变成什么值
- 同一操作引起了哪些库存流水

第一版覆盖全部业务写操作、登录成功、已识别账号的登录拒绝、改密、CSV 导出、订单超时自动关闭。普通商品浏览、购物车列表、订单列表等高频读取不进入操作日志，继续由请求日志承担技术排障；敏感读取可按需加入事件目录，不做全量点击流。匿名无效凭证失败一期先由聚合技术安全日志承接，满足第 6.4 节的限频、容量和保留条件后再逐条或聚合写入 MySQL。

### 非目标

- 不替代 `StockLog` 库存台账、订单状态机或未来的支付/退款流水
- 不记录原始请求体、响应体、请求头或完整查询串
- 不提供客户端“自行上报操作日志”的接口，操作者与结果均由服务端产生
- 不提供日志修改、删除业务接口
- 不把独立原型 `standalone-admin` 的浏览器本地记录当作服务端审计

## 2. 现状梳理

### 2.1 数据模型

核心链路为：

```text
Admin（独立后台身份）

User ── Address
  │──── CartItem ── ProductSku ── Product ── ProductImage
  │──── Order ───── OrderItem       │
  │        │                        └──── Category 仅靠 category 字符串关联
  │        └──── Shipment ── ShipmentTrack
  └──── 操作日志需要同时支持 Admin / User / System / Anonymous

StockLog：仅记录 SKU 库存变化，不是通用操作日志
```

关键事实：

| 模型 | 当前职责 | 对操作日志设计的影响 |
|---|---|---|
| `Product` / `ProductSku` | SKU 是实际价格、库存事实源；商品价格和库存是派生字段 | 商品编辑是一条操作事件，可关联多条库存流水，不应把派生字段重复当成独立事实 |
| `Category` | 与商品没有外键，商品保存分类名字符串 | 分类重命名/迁移记录一个管理命令及影响数量，不能依赖关联查询还原历史名称 |
| `User` / `Admin` | 两套独立身份表，主键都是 `BigInt` | 必须使用 `actor_type + actor_id`，不能让单一外键同时引用两张表 |
| `CartItem` | `(user_id, sku_id)` 唯一，保存数量 | 加购可能实际执行新增或累加，日志记录实际前后数量，而不是只保存客户端增量 |
| `Order` / `OrderItem` | 订单只保存当前状态；明细保存商品、SKU、价格快照 | 操作日志可补状态历史，但不参与订单状态判断；订单仍是状态事实源 |
| `Shipment` | 一单一包裹，保存快递与轨迹状态 | 发货/修正/刷新可审计，但默认不复制运单号和第三方完整响应 |
| `StockLog` | 保存库存差值、变更后库存、原因、引用、操作者字符串 | 保留专用台账；通过操作 ID 关联通用日志，不合并两张表 |

补充约束：

- 商品、SKU、后台账号存在物理删除，所有业务模型均无软删除字段。
- `Order` 的支付目前是模拟支付，没有独立 Payment、PaymentTransaction 或 Refund 模型；商家取消已支付订单也只关单和回补库存，不代表已经退款。
- `created_at/updated_at` 只能说明记录时间，不能还原完整变更过程。
- 操作者和操作目标都不能使用级联删除外键，否则历史会随账号或商品删除而丢失。

主要位置：`apps/api/prisma/schema.prisma:10-265`、`packages/shared/src/types/product.ts:28-61`、`packages/shared/src/types/order.ts:5-20`。

### 2.2 商品、购物车、订单接口落点

以下只列与审计直接相关的接口；常规列表和详情默认不写操作日志。

| 行为 | 方法与路径 | 身份 | 当前实现位置 |
|---|---|---|---|
| 商品导出 | `GET /api/products/export.csv` | 管理员 | `apps/api/src/routes/products.ts:110-145` |
| 批量上下架 | `POST /api/products/batch-status` | 管理员 | 同文件 `:166-184` |
| 批量删除 | `POST /api/products/batch-delete` | 管理员 | 同文件 `:191-206` |
| 新建商品 | `POST /api/products` | 管理员 | 同文件 `:208-242` |
| 复制商品 | `POST /api/products/:id/duplicate` | 管理员 | 同文件 `:244-276` |
| 更新商品/SKU/图片 | `PUT /api/products/:id` | 管理员 | 同文件 `:278-359` |
| 单个上下架 | `PATCH /api/products/:id/status` | 管理员 | 同文件 `:361-371` |
| 单规格快捷调库存 | `PATCH /api/products/:id/stock` | 管理员 | 同文件 `:403-416` |
| 指定 SKU 调库存 | `PATCH /api/products/:id/skus/:skuId/stock` | 管理员 | 同文件 `:418-428` |
| 删除商品 | `DELETE /api/products/:id` | 管理员 | 同文件 `:430-437` |
| 加购/同 SKU 累加 | `POST /api/cart` | 买家 | `apps/api/src/routes/cart.ts:73-107` |
| 修改购物车数量 | `PUT /api/cart/:id` | 买家本人 | 同文件 `:109-128` |
| 删除购物车项 | `DELETE /api/cart/:id` | 买家本人 | 同文件 `:130-138` |
| 购物车/直接下单 | `POST /api/orders` | 买家本人 | `apps/api/src/routes/orders.ts:161-279` |
| 模拟支付 | `POST /api/orders/:id/pay` | 买家本人 | 同文件 `:316-334` |
| 买家取消 | `POST /api/orders/:id/cancel` | 买家本人 | 同文件 `:336-355` |
| 刷新本人订单轨迹 | `POST /api/orders/:id/shipment/refresh` | 买家本人 | 同文件 `:357-373` |
| 确认收货 | `POST /api/orders/:id/confirm` | 买家本人 | 同文件 `:375-388` |
| 管理端订单导出 | `GET /api/admin/orders/export.csv` | 管理员 | `apps/api/src/routes/admin-orders.ts:82-125` |
| 管理端发货 | `POST /api/admin/orders/:id/ship` | 管理员 | 同文件 `:134-176` |
| 管理端取消 | `POST /api/admin/orders/:id/cancel` | 管理员 | 同文件 `:178-198` |
| 超时自动取消 | 无 HTTP 接口，`closeExpiredOrders()` | 系统 | `apps/api/src/routes/orders.ts:137-159` |

下单已在事务中完成扣库存、订单与明细快照、库存流水和购物车清理；发货、取消也已有事务。购物车写入、模拟支付、确认收货等路径在实施审计时需要把业务更新与成功日志进一步收进同一事务。

购物车加购还需先完成 TODO 已有的多实例原子性改造：当前“查旧值 → 计算 → 更新/插入”在并发下可能丢失更新或发生唯一键竞争，仅外包 `inTransaction` 不能保证日志前后值准确。推荐对既有购物车行使用 `SELECT ... FOR UPDATE` 后计算，对新行插入遇到 `(user_id, sku_id)` 唯一冲突时回滚并重试为锁读更新；库存校验、99 件封顶和前后值读取都在同一事务内完成。只有这种串行化语义（或经过证明的等价实现）才承诺逐条记录真实前后数量。

前端调用已经集中在固定入口：Web 为 `apps/web/src/lib/api.ts`；小程序商品为 `apps/miniprogram/src/services/api.ts`，购物车为 `services/cart.ts`，订单为 `services/order.ts`，地址为 `services/address.ts`。审计在服务端完成后，这些业务调用无需额外提交操作者或结果。

### 2.3 其他必须纳入的管理员/用户行为

| 模块 | 覆盖行为 |
|---|---|
| 管理员认证 | 登录成功、已识别账号的拒绝、修改密码；匿名失败按第 6.4 节聚合；不记录密码和令牌 |
| 用户认证与资料 | 小程序登录成功、已识别账号的拒绝、修改本人资料；匿名失败按第 6.4 节聚合；不记录微信 code、openid 和令牌 |
| 后台账号 | 新增、资料修改、重置密码、启禁用、删除；目标账号被删后仍保留名称快照 |
| 买家管理 | 管理端修改买家资料/状态等既有写接口 |
| 分类 | 新增、重命名、排序、删除及商品迁移 |
| 地址 | 新增、修改、设默认、删除；不保存地址和电话的前后值 |
| 快递 | 运单修正、主动刷新、对接开关与缓存配置变更 |
| 系统设置 | 分别记录更新当前设置、保存默认快照、从默认快照恢复；逐字段白名单记录 |
| 上传与资源 | 上传、资源删除、孤儿清理；对象存储副作用与数据库日志分开处理 |
| 操作日志自身 | 导出日志；普通列表/详情读取默认不记录，避免审计噪声 |

身份来自 `requireAuth`、`requireAdmin`、`requireAnyAuth` 写入的 `res.locals.uid/adminId`，不能从请求体或前端页面状态取得。位置：`apps/api/src/auth.ts:68-152`。

## 3. 总体方案：三类记录分工

| 记录 | 存储 | 回答的问题 |
|---|---|---|
| 请求/异常日志 | 现有轮转文件与控制台 | 请求是否报错、耗时、堆栈和技术排障 |
| 操作日志 `OperationLog` | MySQL | 谁对什么业务对象执行了什么，结果及安全的前后值是什么 |
| 专用业务台账，如 `StockLog` | MySQL | 库存具体增减多少、变更后余额是多少 |

不复用 `res.finish` 推断业务成功。响应为 2xx 不能证明审计已持久化，也无法可靠表达领域动作和字段变化。`res.finish` 最多作为声明式路由的失败兜底，且不得替代事务内成功日志。

## 4. 数据模型

建议新增 `operation_logs`，应用预生成 UUID，使库存流水可以在操作日志插入前引用同一操作 ID：

```prisma
model OperationLog {
  id            String    @id @db.Char(36)
  actor_type    String    @db.VarChar(16) // admin / user / system / anonymous
  actor_id      BigInt?   @db.BigInt
  actor_name    String    @default("") @db.VarChar(255)
  module        String    @db.VarChar(32)
  action        String    @db.VarChar(64)
  target_type   String?   @db.VarChar(32)
  target_id     String?   @db.VarChar(255)
  target_name   String    @default("") @db.VarChar(255)
  result        String    @db.VarChar(16) // success / failure / partial
  request_id    String?   @db.Char(36)
  http_method   String?   @db.VarChar(10)
  route         String?   @db.VarChar(255) // 路由模板，不是原始 URL
  error_code    String    @default("") @db.VarChar(64)
  error_message String    @default("") @db.VarChar(500)
  changes       Json?
  metadata      Json?
  ip            String?   @db.VarChar(45)
  user_agent    String?   @db.VarChar(512)
  created_at    DateTime  @default(dbgenerated("CURRENT_TIMESTAMP(0)")) @db.DateTime(0)

  @@index([created_at(sort: Desc), id(sort: Desc)], map: "idx_operation_logs_created")
  @@index([actor_type, actor_id, created_at(sort: Desc), id(sort: Desc)], map: "idx_operation_logs_actor")
  @@index([module, action, created_at(sort: Desc), id(sort: Desc)], map: "idx_operation_logs_action")
  @@index([target_type, target_id, created_at(sort: Desc), id(sort: Desc)], map: "idx_operation_logs_target")
  @@index([request_id], map: "idx_operation_logs_request")
  @@map("operation_logs")
}
```

同时给 `StockLog` 增加可空 `operation_id Char(36)` 及普通索引，不建强制外键：

- 一条商品编辑或订单操作可对应多条库存流水。
- 历史库存流水允许 `operation_id = NULL`。
- 业务回滚时，成功日志与库存流水一起回滚；只有明确进入 `rolled_back` 后，失败日志才可复用同一操作 ID 单独写入，不会留下已提交的孤立成功流水。

设计说明：

- `actor_id` 不关联 `User/Admin`，`target_id` 不关联业务表，避免物理删除破坏历史。
- `actor_name`、`target_name` 是显示快照；`target_id` 用字符串以兼容数字 ID、设置 key 和资源 `type/objectName`。长度 255 覆盖现有最长对象名规则，禁止截断目标标识。
- `module/action` 使用稳定英文代码，中文文案由 Web 映射，不把中文描述当筛选键。
- `changes` 只存白名单字段的标量前后值；`metadata` 只存该事件审核过的业务摘要，不存整行数据库对象。
- `partial` 只用于外部批量资源处理等确有部分完成的操作；数据库事务型业务仍然只能整体成功或失败。
- `request_id` 不唯一；未来一个请求包含多个领域事件时仍可关联。
- 最终 HTTP 状态码只留在请求日志，通过 `request_id` 关联。事务内写操作日志时无法知道提交后的最终响应，不设置需要事后回填的 `status_code` 字段。
- 固定排序为 `created_at DESC, id DESC`。首版沿用项目分页风格，数据量增长后可改游标分页。
- 状态字符串沿用当前 Prisma 风格；稳定的 `actor_type/result` 可在 migration 加 CHECK，业务 `module/action` 由事件目录校验，避免每加一个动作都改数据库 CHECK。

## 5. 事件目录与示例

建议事件代码：

| 模块 | 动作示例 |
|---|---|
| `auth` | `admin_login`、`user_login`、`change_password` |
| `product` | `create`、`update`、`duplicate`、`delete`、`change_status`、`batch_change_status`、`batch_delete`、`adjust_stock`、`export` |
| `category` | `create`、`update`、`reorder`、`delete` |
| `cart` | `add`、`update_quantity`、`delete` |
| `order` | `create`、`pay`、`cancel`、`confirm`、`ship`、`export` |
| `shipment` | `update`、`refresh` |
| `address` | `create`、`update`、`set_default`、`delete` |
| `user` | `update_profile`、`change_status` |
| `admin` | `create`、`update_profile`、`reset_password`、`change_status`、`delete` |
| `settings` | `update`、`update_defaults`、`restore_defaults` |
| `shipping_integration` | `update` |
| `resource` | `upload`、`delete`、`cleanup` |
| `operation_log` | `export` |

典型记录：

| 场景 | 操作者 | 目标 | 内容 |
|---|---|---|---|
| 管理员取消买家订单 | `admin + adminId` | 订单 ID、订单号快照 | `status: paid → cancelled`、`reason_code=merchant_cancel` |
| 买家加购 | `user + uid` | 购物车项 ID，商品/SKU 快照 | `quantity: 0 → 2` 或实际累加前后值 |
| 超时关单 | `system`，名称 `order-timeout` | 订单 ID、订单号快照 | `status: pending → cancelled`、`reason_code=order_timeout` |
| 匿名登录失败（满足第 6.4 节入库条件后） | `anonymous` | 管理员/用户会话 | 聚合窗口、标准原因码、次数；密码和令牌为空 |
| 幂等支付重放 | `user + uid` | 订单 | `result=success`、`metadata.noop=true`、`changes=[]` |

批量命令一期记录一条汇总事件，保存完整受影响 ID、请求数量和实际数量。当前批量接口没有条数上限，实施时应先完成 TODO 中已有的批量上限事项，不能通过静默截断审计 ID 来规避大 JSON。

系统设置三种命令不能共用同一个前值来源：`update` 读取当前设置作为前值，`update_defaults` 读取默认快照作为前值，`restore_defaults` 则读取当前设置作为前值、默认快照作为变更来源。恢复事件记录当前设置的真实前后值，保存快照事件不能误读当前设置。

## 6. 写入接口与事务语义

### 6.1 请求与操作上下文

在最早的全局中间件生成服务端 `request_id`，同时写入响应头、请求日志、异常日志和操作日志。不要直接信任客户端提供的任意关联 ID。

新增独立请求/操作上下文，复用现有 `AsyncLocalStorage` 思路：

- 请求上下文保存 `request_id`、路由模板、经代理解析的 IP、必要事件的 User-Agent。
- 鉴权成功后写入可信 `actor`，保留现有 `res.locals` 以控制改动范围。
- 登录路由是例外：它们没有 `requireAuth/requireAdmin`。管理员密码或微信凭证校验且账号状态检查通过后，登录流程必须显式用数据库记录建立可信 actor；管理员使用 ID 和安全账号/昵称快照，用户使用 ID 和昵称快照，绝不能把 openid 写入 actor。凭证校验失败时保持 `anonymous`。
- 每个业务命令预生成 `operation_id`；库存流水和操作日志共用。
- 系统任务显式建立 `actor=system` 的上下文，每个订单使用独立操作 ID。
- 数据库写入继续通过 `getDb()`，自动复用 `database.ts` 中已有的事务上下文。

### 6.2 对业务代码保持一个小接口

领域代码只负责调用一个记录接口，例如：

```ts
await operationLog.record({
  module: 'order',
  action: 'cancel',
  target: { type: 'order', id: order.id, name: order.order_no },
  result: 'success',
  changes: [{ field: 'status', before: 'pending', after: 'cancelled' }],
  metadata: { reason_code: 'user_cancel' },
})
```

模块内部统一负责：读取操作者与请求上下文、校验事件目录、执行字段白名单和长度限制、选择当前事务客户端、写入数据库。业务路由不得传入原始 `req.body` 作为 `metadata`。

### 6.3 数据库事务型业务的成功与失败

本小节的严格事务策略只适用于数据库可以原子提交的业务，不直接套用到 MinIO 对象操作。

成功路径：

1. 在事务内读取服务端真实的前值。
2. 执行业务变更及专用流水。
3. 在提交前插入 `result=success` 的操作日志。
4. 日志写入失败则整个业务事务回滚，接口不得返回业务成功。

失败路径：

1. 确认业务事务已经回滚，操作上下文进入 `rolled_back`。
2. 在事务外以 `result=failure` 单独写日志。
3. 只保存标准原因码和该原因码对应的固定安全文案；未知异常统一为 `internal_error`，堆栈留在技术异常日志。
4. 失败审计本身写入失败时不得覆盖原业务响应，使用脱敏技术日志兜底并告警。

操作上下文需区分 `pending / committed / rolled_back`，并记录最终结果是否已经写入。事务包装器只能在 `inTransaction` 成功返回后标记 `committed`；事务内调用 `record` 本身不代表已经提交。声明式失败兜底只对 `rolled_back` 或确认没有发生业务提交的请求补写失败日志，`operation_id` 主键再做一层去重。

提交后发生图片清理、响应数据查询或响应发送等异常时，保留已经提交的业务成功事实，仅补技术异常日志或另一条独立资源事件，不能再复用同 ID 插入失败记录，也不能把成功记录更新成失败。业务提交结果与 HTTP 响应结果是两个维度；最终响应状态和耗时由请求日志记录，通过 `request_id` 关联。

### 6.4 稳定错误码与匿名登录事件

事件目录只能声明“这是什么操作”，不能从现有 `{ errors: [...] }` 或 HTTP 400 自动推断精确原因。实施时引入带 `statusCode / errorCode / publicMessage` 的业务错误类型，提前返回分支抛出该类型或显式设置等价结果；统一错误处理把 `publicMessage` 返回给客户端，审计只持久化 `errorCode` 及其固定安全文案。动态商品名、原始 `error.message` 和第三方响应不得成为日志错误文案。

`res.finish` 仅作为未改造分支的通用兜底，记为 `http_4xx` 或 `internal_error`，不能声称得到了精确业务原因；不得替代业务错误类型和事务内成功日志。

匿名登录失败需要单独控制写入放大：现有限流是单进程、按 IP 的 15 分钟 10 次固定窗口，多实例不共享，分布 IP 仍可制造大量记录。因此一期策略为：

- 登录成功及凭证已验证、能够识别数据库账号的拒绝可以写操作日志。
- 匿名无效凭证失败由技术安全日志按登录类型、标准原因码和时间窗口聚合计数，不默认逐条写 MySQL。
- 若后续需要入库，先具备共享限流或等价聚合、单窗口写入上限、表增长告警和明确保留期；429 同样聚合或限频，不能每个拒绝请求放大成一次数据库写入。
- `anonymous` 类型保留给满足上述条件的聚合安全事件；普通无令牌/无效令牌 401 仍只进请求日志。

### 6.5 MinIO 与部分完成结果

外部对象操作无法由 MySQL 回滚，采用“业务完成阶段真实记录、审计尽力写入、技术日志告警”的策略，不承诺补偿并不存在的分布式事务：

| 场景 | 业务与响应语义 | 日志语义 |
|---|---|---|
| 上传对象前或写入对象时失败 | 对象未完整创建，沿用安全错误响应和临时文件清理 | DB 可用时写 `failure`；不得记录 `success` |
| 对象已上传，但审计插入失败 | 对象已经可用，返回实际上传成功和 URL，不谎称已回滚 | 记录脱敏 `audit_write_failed` 技术日志并告警；不能伪报已有审计记录 |
| 单资源已删除，但审计插入失败 | 返回实际删除成功，客户端无需重试删除 | 同上，保留 request/operation ID 供追查 |
| 批量清理部分对象成功、部分失败 | 响应明确返回请求、删除、失败数量及 `partial=true`，不能只返回统一成功 | 写 `result=partial`，metadata 保存完成阶段和数量；全部失败才是 `failure` |
| 数据库业务已提交，后续图片清理失败 | 数据库业务仍为成功，响应需能区分“业务已提交、清理待处理”，避免客户端误判后重试 | 原业务成功事件不变；清理可另写 `resource.cleanup` 的 `failure/partial` 事件 |

资源事件的 `metadata.stage` 使用 `object_written / object_deleted / cleanup_finished` 等稳定代码。若未来要求资源操作也必须具备不可缺失的审计保证，需要另设持久化任务/补偿机制，而不是在当前请求里假定删除或上传可以随数据库回滚。

## 7. 敏感信息白名单

| 数据 | 默认策略 |
|---|---|
| 商品名称、分类、状态、价格、库存、SKU 数量 | 可记录必要前后值；描述和图片只记录是否变化或数量 |
| 购物车商品/SKU ID、数量 | 可记录 |
| 订单号、状态、金额、商品件数、下单来源 | 可记录必要摘要 |
| 地址收货人、电话、省市区、详细地址 | 不记录值，只记录地址 ID、默认标记和变更字段名 |
| 订单收货快照、备注、取消原因自由文本 | 不复制到操作日志 |
| 快递运单号、第三方完整响应 | 不记录；可记录包裹 ID、承运商代码、刷新结果和状态 |
| 用户 openid、微信 code | 禁止记录 |
| 密码、密码散列、新旧 token、Authorization、token_version | 禁止记录 |
| 原始请求体/响应体/headers/完整 URL/查询值/搜索关键词 | 禁止记录 |
| 原始异常、SQL、堆栈、第三方密钥 | 禁止进入操作日志 |
| IP、User-Agent | 仅登录、安全事件及确有审计需要的管理员事件记录；其余默认不采集 |

这里采用白名单，而不是仅靠 `password/secret/token` 等关键词做黑名单脱敏。现有 `sanitizeRequestUrl` 只适用于请求 URL，不能替代事件字段审核。

## 8. 查询接口与 Web 页面

### 8.1 管理端接口

仅主管理员可访问：

```text
GET /api/admin/operation-logs
GET /api/admin/operation-logs/:id
GET /api/admin/operation-logs/export.csv
```

挂载顺序为 `requireAdmin → requireSuperAdmin`，`/export.csv` 必须注册在 `/:id` 之前。复用主账号权限时应把 `requireSuperAdmin` 当前“管理后台用户”的专属错误文案改成通用文案。

列表参数建议：

- `page/pageSize`：默认 `1/20`，`pageSize <= 50`，使用安全整数解析
- `actorType/actorId`
- `module/action`
- `result`
- `targetType/targetId`
- `requestId`
- `startDate/endDate`：仅接受 `YYYY-MM-DD`，结束日期转为下一日日界，使用 `[start, nextDayAfterEnd)` 半开区间
- `keyword`：限制长度，仅匹配操作者快照、目标快照、事件代码、请求 ID，不搜索原始请求内容

日期边界一期沿用项目“数据库本地日期的 UTC 字面量”约定，不另造业务时区。新增统一日期边界函数，严格拆解年月日并用 `Date.UTC(year, month - 1, day)` 构造边界，与 `databaseNow()` 和 Prisma 适配器的读写约定一致；不得直接依赖运行服务器的 `new Date(year, month, day)` 本地时区，也不得用日期字符串隐式解析。跨日和不同 `TZ` 环境必须有相同业务日界的回归。

列表响应沿用 `{ logs, total, page, pageSize }`；详情返回 `{ log, stockLogs }`，其中 `stockLogs` 直接按 `operation_id = log.id` 查询并按流水 ID 排序，不复用“某商品最新 100 条”的现有接口。导出沿用现有 `escapeCsvCell`，限制最多 5000 条，并为导出行为本身写一条操作日志。关键词等敏感筛选值不写入该导出日志。

不提供 PUT/PATCH/DELETE，不向买家开放通用审计查询。未来若给买家展示“我的订单动态”，应按订单归属重新查询并返回专用 DTO，而不是直接暴露完整操作日志。

### 8.2 Web 落地

新增 `/operation-logs`，放入“系统”子菜单和移动端“系统”分组，仅主管理员可见；路由直达仍由 API 强制鉴权。

页面包含：

- 时间、操作者类型与名称、模块/动作、操作对象、结果、请求 ID
- 上述结构化筛选、服务端分页、详情抽屉
- 详情中的字段前后值、业务摘要、安全错误原因、路由模板
- 关联库存流水；目标已删除时只展示快照，不生成失效链接

共享类型放 `packages/shared/src/types/operation-log.ts` 并从类型入口导出，包含 `OperationLogListResult` 与 `OperationLogDetailResult = { log, stockLogs }`。现有共享 `StockLog` 同步增加 `operation_id: string | null`，历史数据用 `null` 表示；API 的字段白名单与事件策略留在服务端，不下发到客户端。

## 9. 测试与验收

### 单元测试

- 事件目录、字段白名单、JSON 大小与数组长度限制
- 操作者快照、登录路由显式 actor、匿名/系统身份、请求 ID 传播
- 业务错误类型到稳定 `errorCode` 的映射；`finish` 只能退化为通用原因码
- 未知异常不泄露原始消息，敏感字段序列化回归
- 最长资源对象标识完整保存，不发生 64 字符截断或目标冲突
- 查询参数白名单、安全分页、数据库本地日界、关键词转义
- CSV 公式注入和脱敏

### MySQL + MinIO 集成回归

- 商品、购物车、下单、支付、取消、发货、确认收货成功均恰好产生预期事件
- 加购覆盖新增与累加；双进程并发加购不丢更新、不产生伪前后值，每条日志的前后数量能与最终数量核对
- 订单创建分别覆盖购物车与直接购买；库存不足/下架时业务回滚且保留失败日志
- 支付/取消竞争、幂等重放不会伪造第二次状态迁移；无操作重放标记 `noop`
- 商品编辑一单事件关联多条库存流水，日志详情 `{ log, stockLogs }` 完整返回同一操作 ID 的流水
- 超时关单操作者为 `system`，未成功认领不写成功事件
- 数据库事务型业务强制操作日志插入失败时，业务变更和库存流水同时回滚
- 提交后的外部清理/响应异常不会把同一操作重复写成失败，一次业务尝试最多一个最终结果
- 业务失败日志写入失败时不改变原响应；同一 400 的不同业务原因有不同稳定错误码，未知异常只记 `internal_error`
- 登录成功由登录路由显式建立可信 actor，用户快照不含 openid；改密、后台账号管理覆盖成功与预期失败
- 匿名失败一期不产生无界逐条 MySQL 写入，聚合事件具备窗口上限；429 不会放大数据库写入
- 设置分别验证更新当前值、保存默认快照、恢复默认值的前值来源和前后值
- 上传/删除“对象已完成但审计失败”按实际成功响应并留下技术告警；批量清理部分失败返回明确计数和 `partial`
- 普通管理员读取日志为 403，买家令牌为 401；未认证调用方不能伪造操作者或写业务成功事件
- 删除商品或后台账号后，历史日志的操作者和目标快照仍可查询
- 日志中不出现密码、token、微信 code/openid、电话、详细地址、备注和原始异常
- 请求日志与操作日志携带相同 `request_id`
- 在 UTC 与非 UTC 的 `TZ` 环境下验证跨日筛选，数据库本地日界不偏移

新接口和行为同步加入 `scripts/smoke-api-ts.mjs`。实施后执行：

```bash
pnpm typecheck && pnpm -r lint && pnpm test
# 涉及 apps/web 的实现再加：
pnpm build:web
```

## 10. 推荐实施顺序

1. **基础设施**：Prisma migration、共享类型、请求 ID、操作上下文、事件目录、稳定业务错误类型和记录模块。
2. **核心交易垂直切片**：商品、购物车、订单、登录和超时关单；先完成购物车原子加购，同步修正下单通配 catch 导致的错误分类问题，不能将内部异常原文写入审计。
3. **补齐管理面**：分类、地址、用户/后台账号、快递、三种设置命令、上传与资源；外部对象操作落实第 6.5 节的部分完成语义。
4. **查询与展示**：主管理员查询接口、`{ log, stockLogs }` 详情、CSV 导出、Web 操作日志页面。
5. **运维治理**：表体积与写入失败监控、备份策略、按确认的隐私/业务要求制定保留期。匿名安全事件未完成聚合、写入预算和保留策略前不逐条入库；其他审计数据在保留期未确认前不擅自自动删除。

完成每一层都补对应回归；只有全部验收命令通过后才勾选 TODO，不以“设计完成”代替“服务端审计已完成”。
