# MLTTC 管理员站点结构说明

> 读取时间：2026-12-19  
> 仓库：`D:\mlttc\admmlttc`（分支 `main`，HEAD `582e295`）  
> 说明：本文档基于当前工作区源码静态阅读整理，未修改任何源码或配置。

## 1. 站点概览

- 定位：MLTTC 管理员后台（时刻表审核、车辆审核、用户信息、错误报告）。
- 技术栈：静态多页 HTML/CSS + 原生 ES Modules + Cloudflare Pages Functions + Cloudflare D1 + KV。
- 没有构建步骤：没有 `package.json`、`wrangler.toml`、打包配置或路由重写文件，HTML、CSS、JS 直接由 Pages 托管。
- 部署绑定通过 Cloudflare Pages 环境提供：
  - D1：`env.mlttcd`（主站共享数据库）
  - KV：`env.mlttckv`（限流计数，可缺省；缺省时自动放行）
  - 密钥：`env.JWT_SECRET`（JWT HS256 签名）
- 站点入口：`index.html` 是管理员登录页，登录成功后进入 `admin.html`。
- 管理员会话：JWT 存在浏览器 `sessionStorage`，前端用 `Authorization: Bearer <token>` 调用管理 API。

## 2. 请求与文件总览

```
浏览器
  ├─ 静态页面（*.html）
  ├─ 页面脚本（src/、lib/、style/、asset/）
  └─ /api/*  ──► functions/_middleware.js（限流 + 安全响应头）
                    ├─ functions/api/admin-login.js     POST  登录
                    ├─ functions/api/profile.js         GET   当前管理员资料
                    ├─ functions/api/admin.js           GET/POST 时刻表审核
                    ├─ functions/api/admin-stats.js     GET   审核/用户统计
                    ├─ functions/api/admin-users.js     GET   用户分页
                    ├─ functions/api/admin-reports.js   GET/POST 错误报告
                    ├─ functions/api/admin-vehicles.js  GET/PATCH 车辆审核
                    ├─ functions/api/timetable-D1.js    GET/POST 时刻表详情与修改
                    └─ functions/api/test.js            GET   连通性探针
                    │
                    ├─ D1: mlttcd（USER / TIMETABLE / TIMETABLE_REPORT / VEHICLE）
                    └─ KV: mlttckv（限流窗口计数）
```

## 3. 目录结构

```
admmlttc/
├─ index.html                 管理员登录页（唯一登录入口）
├─ admin.html                 管理员面板（资料、统计、功能菜单）
├─ admin-review.html          时刻表审核
├─ admin-detail.html          时刻表详情 + 该条目的错误报告
├─ admin-edit.html            修改时刻表（当前无页面入口链接）
├─ admin-reports.html         错误报告处置中心
├─ admin-users.html           用户信息（分页）
├─ admin-vehicles.html        车辆审核
├─ _headers                   Pages 静态响应头
├─ README.md                  项目说明与版本记录（部分内容已落后于代码）
├─ functions/
│  ├─ _middleware.js          全站入口：限流 + 统一响应头
│  ├─ auth.js                 JWT 签发/校验；Cookie 辅助（当前 Cookie 路径未启用）
│  ├─ _lib/
│  │  ├─ auth-guard.js        requireAdmin：JWT + 数据库实时角色/邮箱复核
│  │  ├─ password.js          PBKDF2-SHA256 密码哈希/校验
│  │  ├─ rate-limit.js        KV 固定窗口限流（失败放行）
│  │  ├─ request-auth.js      Bearer/Cookie 取 token（当前未被引用）
│  │  └─ response.js          JSON 响应工具
│  └─ api/                    9 个 Pages Functions 接口文件（见第 5 节）
├─ src/
│  ├─ auth-header.js          主题/强调色初始化与切换
│  ├─ core/auth.js            sessionStorage 会话与页面守卫
│  ├─ pages/                  7 个页面脚本
│  └─ utils/                  toast.js、role.js
├─ lib/
│  ├─ vehicle-review.mjs      车辆审核角色与角色归一化
│  └─ ui/
│     ├─ init.mjs             Web Components 注册入口（顶层 await 加载模板）
│     ├─ templates.html       Shadow DOM 模板与样式
│     ├─ popup.mjs            showConfirm / showPrompt
│     └─ elementring.mjs      轻量字符串模板工具（当前未被引用）
├─ style/
│  ├─ main.css                基础设计令牌与通用样式（1790 行）
│  ├─ index.css               登录/面板样式（@import main.css）
│  ├─ timetable.css           审核/列表样式（@import main.css）
│  ├─ timetable-detail.css    详情/报告样式（@import main.css）
│  └─ admin-vehicles.css      车辆审核专属样式
├─ asset/bg-main.jpg          背景图（约 2.55 MB）
├─ tests/admin-vehicles.test.mjs  独立 Node 测试（依赖外部迁移 SQL）
├─ temp/                      临时目录（任务完成后清空）
├─ .wrangler/                 Wrangler 本地缓存
└─ .gitignore
```

## 4. 页面与前端脚本

| 页面 | 作用 | 脚本 | 主要 API / 跳转 |
| --- | --- | --- | --- |
| [index.html](index.html) | 管理员登录：邮箱/昵称 + 密码 + 管理员令牌 | 内联脚本 | `POST /api/admin-login`；成功后写入 `sessionStorage` 并跳 `/admin.html` |
| [admin.html](admin.html) | 面板：管理员资料、数据统计、功能菜单 | [admin.js](src/pages/admin.js) | `GET /api/profile`、`GET /api/admin-stats`；菜单进入审核/车辆/用户/报告页 |
| [admin-review.html](admin-review.html) | 时刻表审核：逐条通过/驳回，已审核卡片 | [admin-review.js](src/pages/admin-review.js) | `GET /api/admin`、`POST /api/admin`；卡片进入 `/admin-detail.html?id=...` |
| [admin-detail.html](admin-detail.html) | 时刻表完整详情 + 该时刻表的错误报告 | [admin-detail.js](src/pages/admin-detail.js) | `GET /api/timetable-D1?id=`、`GET /api/admin-reports?id=` |
| [admin-edit.html](admin-edit.html) | 修改时刻表并重新提交审核 | [admin-edit.js](src/pages/admin-edit.js) | `GET/POST /api/timetable-D1`；当前无入口链接 |
| [admin-users.html](admin-users.html) | 用户列表（身份徽标、前端分页） | [admin-users.js](src/pages/admin-users.js) | `GET /api/admin-users?limit=&offset=` |
| [admin-reports.html](admin-reports.html) | 错误报告按 待处理/已处理/全部 筛选并处置 | [admin-reports.js](src/pages/admin-reports.js) | `GET /api/admin-reports?status=`、`POST /api/admin-reports` |
| [admin-vehicles.html](admin-vehicles.html) | 车辆审核：待审逐条审核 + 已审列表 | [admin-vehicles.js](src/pages/admin-vehicles.js) | `GET/PATCH /api/admin-vehicles` |

### 前端公共层

- [src/core/auth.js](src/core/auth.js)：读取/解析/清理 `admin_token`、`admin_email`、`admin_logged_in`；`requireAdminSession()` 做前端过期与角色守卫（不校验签名）。
- [src/auth-header.js](src/auth-header.js)：深浅色主题（localStorage `mlttc-theme`）与强调色（`mlttc-accent`，与主站共享）切换。
- [src/utils/toast.js](src/utils/toast.js)：顶部轻提示；[src/utils/role.js](src/utils/role.js)：`adm` → 管理员、`station` → 站长、其他 → 普通用户。
- [lib/ui/init.mjs](lib/ui/init.mjs) + [lib/ui/templates.html](lib/ui/templates.html)：定义并渲染 `hcw-button`、`hcw-input`、`hcw-textarea`、`hcw-popup`、`hcw-body-footer`、`hcw-flex`、`hcw-hero`、`hcw-modal-root`（Shadow DOM）；`hcw-body-header`、`hcw-article`、`hcw-card` 等标签直接由普通 CSS 选择器样式化，并未注册为自定义元素。
- 样式：[style/index.css](style/index.css)、[style/timetable.css](style/timetable.css)、[style/timetable-detail.css](style/timetable-detail.css) 均 `@import './main.css'`；[style/admin-vehicles.css](style/admin-vehicles.css) 为车辆页专属样式。

## 5. 后端 API 一览

| 方法与路径 | 鉴权 | 参数 / 请求体 | 行为与返回 |
| --- | --- | --- | --- |
| `POST /api/admin-login` | 公开（受最严限流） | `{ email, password, adminToken }`；`email` 含 `@` 按邮箱、否则按昵称查 | 校验 PBKDF2 密码、`USER.adm` 为 `adm`/`station`、`USER.TAK`；签发 3 天 JWT（`userId/email/role='admin'`） |
| `GET /api/profile` | Bearer JWT | 无 | 返回当前管理员的 `id,email,NAME,city,registertime,adm` |
| `GET /api/admin` | Bearer JWT + admin | 无 | `{ success, unreviewed, reviewed, rejected }`；关联 `USER` 得 `WRITER_NAME` |
| `POST /api/admin` | Bearer JWT + admin | `{ id, action:'approve'|'reject' }`（兼容 `{ id, pass:1 }`） | 通过：`PASS=1,BACK=0`；驳回：`PASS=0,BACK=1`；`PASSER` 取 JWT 邮箱；记录不存在 404；不提供删除 |
| `GET /api/admin-stats` | Bearer JWT + admin | 无 | `{ unreviewed, reviewed, rejected, users }`；D1 `batch()` 合并两条查询 |
| `GET /api/admin-users` | Bearer JWT + admin | `limit`（1–100，默认 20）、`offset`（默认 0） | 返回 `{ users:[{id,NAME,adm}], limit, offset, hasMore }`；不返回邮箱/密码/TAK |
| `GET /api/admin-reports` | Bearer JWT + admin | `?id=<时刻表ID>` 或 `?status=open|resolved|all` | `id` 模式返回该条目报告（≤100 条）；否则返回全部/筛选报告（≤200 条，联表取城市线路等）；表/列未建时降级 200 + 空列表 + `note` |
| `POST /api/admin-reports` | Bearer JWT + admin | `{ reportId, action:'restore'|'return', note? }` | 同一 D1 batch 内关闭该 `TID` 全部 `open` 报告并更新时刻表状态（恢复上线 / 返还写入者）；重复处置 409 |
| `GET /api/timetable-D1` | Bearer JWT + admin | `?id=<时刻表ID>`（≤20 字符，不能为 `0`） | 返回单条时刻表及作者昵称 `WRITER_NAME` |
| `POST /api/timetable-D1` | Bearer JWT + admin | `{ id, city?, way?, start?, end?, special?, time1?, time2?, etime? }` | 更新给定字段，并置 `PASS=0,BACK=0,PASSER=当前管理员`、刷新 `WRITETIME`；需记录存在且写入者匹配；无删除 |
| `GET /api/admin-vehicles` | Bearer JWT + admin/station，同源 | `scope=pending|reviewed`、`after=<12 位 ID 游标>` | 每页 20 条；待审按 ID 升序、已审按 ID 降序，返回 `{ items, next }`；已审附加 `pass/passer/passTime` |
| `PATCH /api/admin-vehicles` | 同上 + JSON Content-Type | `{ id:'12位数字', decision:'approve'|'reject' }` | 仅当 `PASS=0` 时更新：approve → `PASS=1`，reject → `PASS=-1`，写 `PASSER=当前用户 ID`、`PASSTIME=ISO`；已处理/不存在 409 |
| `GET /api/test` | 公开 | 无 | 返回固定文本 `Hello from function` |

公共实现：[functions/_lib/response.js](functions/_lib/response.js) 统一 JSON 结构；[functions/_lib/auth-guard.js](functions/_lib/auth-guard.js) 每次请求重新查库核对账号存在、邮箱与当前 `USER.adm` 角色；[functions/_lib/password.js](functions/_lib/password.js) 使用 PBKDF2-SHA256 100000 次迭代、16 字节盐。

## 6. 数据层

代码中引用的 D1 表/字段（仓库内不含建表 SQL，表结构由主站或外部迁移维护）：

- `USER`：`id, email, NAME, password, adm, TAK, city, registertime`
- `TIMETABLE`：`ID, CITY, WAY, START, END, SPECIAL, TIMEONE, TIMETWO, STARTTIME, WRITER, WRITETIME, PASSER, PASS, BACK`
- `TIMETABLE_REPORT`：`ID, TID, EMAIL, CONTENT, STATUS, WRITETIME, RESOLVEDBY, RESOLVEDTIME, RESOLUTION, RESOLVENOTE`；页面状态筛选使用 `open` / `resolved`
- `VEHICLE`：`ID`（12 位）、`SELFNO, COMPANY, BRANCH, MODEL, OPERATIONSTATUS, FUELTYPE, VIN, FACTORYNO, VEHICLETYPE, PLATE, PLATEREGION, PLATEPREFIX, PLATESUFFIX, ENGINE, MOTOR, BATTERY, TRANSMISSION, AXLE, CHASSIS, TIRE, SUSPENSION, STEP, AIRCONDITIONER, DOOR, FACTORYDATE, ONLINEDATE, SCRAPDATE, REMARK, WRITER, WRITETIME, FINGERPRINT, PASS, PASSER, PASSTIME`

状态约定：时刻表 `PASS=1` 已通过、`BACK=1`（或历史文本 `'时刻表被驳回'`）已驳回、其余待审核；车辆 `PASS=0` 待审、`PASS=1` 通过、`PASS=-1` 驳回。

## 7. 认证、权限与安全

- 登录身份来源：`USER.email`（输入含 `@`）或 `USER.NAME`（不含 `@`）。
- 可登录角色：`adm` 与 `station`（去空格、忽略大小写）。
- JWT：HS256，有效期 259200 秒（3 天），payload 为 `{ userId, email, role:'admin', iat, exp }`。
- 前端守卫：仅解析 payload 检查 `exp` 与 `role`，不验签；真正的权限由每个 API 的 `requireAdmin()` 校验。
- 数据库实时角色映射（[functions/_lib/auth-guard.js](functions/_lib/auth-guard.js)）：
  - `adm` / `admin` → `['admin']`
  - `station` → `['admin', 'vehicle-review']`
  - 其他/空 → 无管理权限
- 前端另有遗留的 `vehicle-review` 角色分支（[lib/vehicle-review.mjs](lib/vehicle-review.mjs)），但当前登录接口只会签发 `role='admin'`；站长在数据库中同样获得车辆审核权限。
- Cookie 辅助函数（[functions/auth.js](functions/auth.js) 的 `setAuthCookie` / `clearAuthCookie` 等）和 [functions/_lib/request-auth.js](functions/_lib/request-auth.js) 当前没有接口调用；实际会话只走 `sessionStorage` + Bearer。

### 限流与响应头（当前代码实际行为）

[functions/_middleware.js](functions/_middleware.js) 对全站请求生效：

| 范围 | 规则 | 是否消耗 KV |
| --- | --- | --- |
| `/api/admin-login` | 每 IP 5 分钟 10 次（不分方法） | 是 |
| 非静态资源的写方法（POST/PUT/DELETE/PATCH） | 每 IP 1 分钟 120 次 | 是 |
| GET/HEAD/OPTIONS 读请求、HTML 导航 | 不限制 | 否 |
| 静态资源（`/lib/`、`/style/`、`/asset/`、`/assets/`、`/favicon` 及常见扩展名） | 跳过限流 | 否 |

- 超限返回 `429` + `Retry-After`；KV 未绑定或异常时自动放行。
- 中间件统一追加 `X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`X-Frame-Options: DENY`；`/api/` 响应追加 `Cache-Control: no-store`。
- [_headers](_headers) 另为所有静态资源声明 `X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options`、`Permissions-Policy: camera=(), microphone=(), geolocation=()`。
- 车辆审核接口自身还校验 `Origin` 同源、`Sec-Fetch-Site`、`Content-Type: application/json`。

## 8. 测试

- [tests/admin-vehicles.test.mjs](tests/admin-vehicles.test.mjs)：使用 Node 22.13+ 内置 `node:sqlite`，通过环境变量 `VEHICLE_MIGRATION` 指向外部 `0001_vehicle.sql` 迁移文件；覆盖登录与角色标签、车辆队列分页、鉴权/降权、跨源/类型/方法校验、通过/驳回及冲突。
- 仓库没有 `package.json` 测试脚本，测试需自行用 Node 运行并注入迁移路径。

## 9. 静态阅读发现的不一致与风险（未修改）

1. **登录跳转目标不存在**：[src/core/auth.js:23](src/core/auth.js#L23) 默认 `ADMIN_LOGIN_PAGE = '/admin-login.html'`，但仓库只有登录页 [index.html](index.html)。`admin-review.js`、`admin-detail.js`、`admin-edit.js`、`admin-users.js`、`admin-reports.js` 均使用默认守卫；其中 review/users/reports 的退出按钮也显式跳 `/admin-login.html`。若部署侧没有重写规则，未登录访问这些页或退出会落到 404。`admin.html` 与 `admin-vehicles.js` 已显式改为 `/index.html`，可作对照。
2. **README 限流说明与代码不一致**：[README.md](README.md) 仍写“其他 /api/* 1 分钟 120 次、HTML 导航 1 分钟 120 次、`GET /api/timetable-D1?id=` 30 次/分钟”；而当前 [functions/_middleware.js](functions/_middleware.js) 只对登录和写方法限流，[functions/api/timetable-D1.js](functions/api/timetable-D1.js) 已删除 30 次/分钟逻辑，[functions/_lib/rate-limit.js](functions/_lib/rate-limit.js) 的注释也仍保留旧调用说明。
3. **README 目录树未覆盖新增文件**：缺少 `admin-stats.js`、`admin-vehicles.js`、`admin-reports.js`、`tests/` 等条目；README 版本标为 1.7.3。
4. **修改页没有入口**：[admin-edit.html](admin-edit.html) 及 [admin-edit.js](src/pages/admin-edit.js) 存在，但全仓库没有从其他页面跳转到它的链接（详情页与审核页均未提供“修改”按钮）。
5. **测试断言与登录实现不一致**：[tests/admin-vehicles.test.mjs:90](tests/admin-vehicles.test.mjs#L90) 期望管理员令牌错误返回 `403`，当前 [functions/api/admin-login.js:63-65](functions/api/admin-login.js#L63-L65) 返回 `401`。
6. **遗留未引用模块**：[functions/_lib/request-auth.js](functions/_lib/request-auth.js)、[lib/ui/elementring.mjs](lib/ui/elementring.mjs) 未被任何源码引用；Cookie 登录路径也未启用。
7. **无本地部署配置**：仓库缺少 `wrangler.toml`/`wrangler.jsonc`、D1/KV 绑定声明及建表 SQL；部署需依赖 Cloudflare Pages 控制台环境与外部迁移文件。

## 10. 结论

该仓库是一个无构建步骤的 Cloudflare Pages 管理后台：8 个静态页面、7 个页面脚本、9 个 Functions 接口，围绕 D1 中的用户、时刻表、错误报告和车辆四类数据工作。当前最值得优先核对的是登录守卫指向不存在的 `/admin-login.html`、README/测试与现有实现的偏差，以及缺少入口的 `admin-edit.html`。
