# admmlttc

MLTTC 管理员站点（Cloudflare Pages + D1 + KV）。

## 2026 界面布局与个人信息面板

- 全站管理页统一为新版调度台视觉与响应式页头：品牌 + 单行横向导航（工作台 / 时刻表审核 / 车辆审核 / 错误报告 / 用户信息 / 个人信息）+ 用户胶囊入口；移动端导航可横向滚动。
- 工作台、审核、报告、用户、详情与编辑页全部改用新版页面标题、面板、指标与列表布局；新增 `style/admin-ui.css` 统一管理端布局，不改变既有接口与 DOM id。
- 新增管理员个人信息面板 `/admin-profile.html`：账号资料、昵称/所在地修改、当前会话与令牌到期倒计时、权限范围、明暗主题与强调色设置。
- `GET /api/profile` 返回管理员资料；新增同源 `PUT /api/profile`，仅允许当前管理员修改自己的昵称（最多 6 字、不可重复、不可含 @）与所在地（最多 6 字）。

## 1.7.4 追加更新：车辆审核对齐时刻表

- 已审核车辆改为与已审核时刻表一致的可点击卡片：点击进入 `admin-vehicle-detail.html?id=...` 独立详情页，展示全部车辆字段、审核状态、提交人/审核人及时间，不再使用折叠面板展开。
- 待审核车辆改为与时刻表一致的逐条审核流程：点击「审核车辆」进入审核区，全量车辆资料直接分组展示（无折叠）、显示「第 X 条 / 共 Y 条」，通过/驳回后自动进入下一条，结束后显示空态与「返回」按钮。
- 通过/驳回统一使用顶部轻提示，不再弹出原生确认框；已审核列表同时显示已通过和已驳回状态。
- 新增 `GET /api/admin-vehicles?id=<12位ID>` 单条详情接口；审核页与详情页共用 `src/utils/vehicle-display.js` 的字段分组与渲染函数，确保两处数据显示一致。

## 1.7.4 修复

- 统一未登录/退出后的跳转地址为 `/index.html`，修复部分管理页跳转到不存在的 `/admin-login.html` 的问题。
- 车辆审核的已审核列表现在同时包含已通过（`PASS=1`）和已驳回（`PASS=-1`）记录，并在卡片上显示审核结果；提交人、审核人由接口关联 `USER` 表返回名称后展示。
- 时刻表详情页增加「修改时刻表」入口，可直接进入 `admin-edit.html?id=...`。
- 修复 `hcw-button` 在带有 `disabled` 属性时仍会触发点击监听的问题。
- 清理未被引用的 `functions/_lib/request-auth.js` 与 `lib/ui/elementring.mjs`；`functions/auth.js` 中的 Cookie 辅助函数仍保留，当前登录流程只使用 `sessionStorage` + Bearer。
- 对齐 README、限流注释和车辆审核测试（管理员登录失败统一返回 401）。

## 1.7.3 安全更新

- 管理接口每次请求重新核对账号状态与数据库当前角色；管理员时刻表编辑从 D1 获取记录作者，并由服务端写入审核人和时间。
- 审核卡片、用户列表及编辑校验提示将外部和数据库内容作为文本渲染。用户列表 API 分页返回，不包含邮箱字段。
- 错误报告处置在单个 D1 批次中条件更新，要求报告仍待处理且关联时刻表存在；重复处置返回冲突。
- API 响应禁止缓存，增加 `nosniff`、Referrer Policy 和禁止框架嵌入等响应头；登录页不再加载第三方分析脚本。
- 管理员 JWT 仍保存在浏览器 `sessionStorage`。HttpOnly 管理会话、CSP、Cloudflare Access/WAF 与限流策略仍需后续迁移或在部署环境核验。

## 目录结构

```
functions/      Pages Functions（后端）
  _middleware.js      全站请求限制中间件
  auth.js             JWT 签发/校验（Cookie 辅助当前未启用）
  _lib/               公共模块：auth-guard / response / password / rate-limit / 反馈清理
  api/                接口：admin-login、admin、admin-stats、admin-users、admin-reports、
                      admin-vehicles、profile、timetable-D1、test
src/            前端脚本
  auth-header.js      主题与强调色
  core/auth.js        管理端会话与 JWT
  utils/              toast（轻提示）、role（身份文案）、vehicle-display（车辆字段分组与渲染）
  pages/              各页面脚本（admin / admin-users / admin-review / admin-detail /
                      admin-edit / admin-reports / admin-vehicles / admin-vehicle-detail）
style/          样式：main / index / timetable / timetable-detail / admin-vehicles
lib/ui/         自定义元素（hcw-button 等，Shadow DOM）
lib/vehicle-review.mjs  车辆审核角色与权限判断
tests/          独立 Node 测试（admin-vehicles.test.mjs）
docs/           维护文档与主站交接文档
asset/          静态图片资源
_headers        Cloudflare Pages 静态响应头
```

## 请求限制（防请求过多）

由 `functions/_middleware.js` 统一实施：按客户端 IP 计数（存 KV `mlttckv`），超限返回 `429`，响应体
`{ success: false, error, message, retryAfter }` 并带 `Retry-After` 头。

| 范围 | 额度 |
| --- | --- |
| `/api/admin-login` | 每 IP 5 分钟 10 次（防暴力破解，不分方法） |
| 非静态资源的写方法（POST/PUT/DELETE/PATCH） | 每 IP 1 分钟 120 次 |
| GET/HEAD/OPTIONS 读请求、HTML 页面导航 | 不限制，不消耗 KV |
| 静态资源（css/js/图片/字体） | 不限制，不消耗 KV |

- 调整额度：修改 `functions/_middleware.js` 的 `pickLimit()`。
- 公共实现：`functions/_lib/rate-limit.js`；未绑定 KV 或 KV 异常时**自动放行**，保证站点可用性。
- `GET /api/timetable-D1?id=` 已不再单独做 KV 限流；读请求的滥用交由 Cloudflare WAF / 速率限制处理。

## 车辆审核（v1.6.2，v1.7.4 对齐时刻表）

管理首页的「车辆审核」可查看待审核车辆资料，支持通过发布与驳回。管理员（`USER.adm` 为 `adm`）和站长（`STATION`）均可查看待审与已审核车辆，并通过或驳回待审记录。管理站的 `mlttcd` 绑定使用主站的 D1 数据库及 `VEHICLE` 表。

- 车辆审核页（`admin-vehicles.html`）与时刻表审核页保持同一套模式：入口为「审核车辆」按钮 + 已审核卡片网格；已审核卡片点击进入 `admin-vehicle-detail.html`；待审核区逐条展示全量资料，通过/驳回后进入下一条。
- `GET /api/admin-vehicles` 返回 `{ items, next }`。用 `after` 传入上页返回的 12 位游标继续读取；`scope` 取 `pending`（默认，待审核）或 `reviewed`（已审核，含 `PASS=1` 已通过与 `PASS=-1` 已驳回）。
- `GET /api/admin-vehicles?id=<12位车辆ID>` 返回单条车辆详情 `{ success: true, data }`，不限制 `PASS` 状态，供车辆详情页使用。
- 列表与详情通过 `USER` 表关联返回 `writerName`，已审核记录另返回 `passerName` 与 `pass`，页面显示名称并在无名称时回退到用户 ID。
- `PATCH /api/admin-vehicles` 接受 `{ id, decision }`，其中 `decision` 为 `approve` 或 `reject`。记录已处理或不存在时返回 `409`。
- 两种请求均使用管理站 Bearer 令牌，审核写入需要同源 JSON 请求。

## 反馈审核闭环

已核实的时刻表/车辆反馈会先下架资料并通知作者修改；作者重新提交后，资料仍待管理员复核，通过后才恢复上线并完成反馈。未采纳反馈不改变资料。主站需按 [docs/MAIN_SITE_REPORT_HANDOFF.md](docs/MAIN_SITE_REPORT_HANDOFF.md) 接入作者提醒和原反馈用户结果收件箱，并为 `VEHICLE_REPORT` 部署 `WORKFLOW_STATUS` 迁移。

## 反馈数据保留

时刻表错误报告和车辆问题反馈在修正上线或未采纳后，满 3 天清理。当前管理端为 Cloudflare Pages Functions，仓库没有可用的 Cron Trigger；清理在管理员读取任一反馈列表时执行，仍等待作者修改/管理员复核的反馈保留。若要求不依赖管理员访问、到期后准时后台删除，需将清理函数部署为带 Cron Trigger 的 Cloudflare Worker。

## 错误报告（v1.4.0，v1.5.1 扩展处置）

主站的时刻表详情页新增「错误报告」入口，用户提交的错误说明写入 D1 表 `TIMETABLE_REPORT`
（建表 SQL 在**主站仓库** `functions/TIMETABLE_REPORT.sql`，需在 D1 控制台执行一次）。
本仓库负责查看与处置：

- 接口（均需 `Authorization: Bearer <管理员 JWT>` 且 JWT 的 `role === 'admin'`）：
  - `GET /api/admin-reports?id=<时刻表ID>`：返回该条时刻表的报告，按 `WRITETIME` 倒序，最多 100 条。
  - `GET /api/admin-reports?status=open|resolved|all`：列出全部报告（缺省 `all`，最多 200 条，联表返回城市、线路、写入者昵称等）。
  - `POST /api/admin-reports`：接受 `{ reportId, action: 'restore' | 'return', note? }`，在同一个 D1 batch 内关闭该时刻表下的待处理报告并更新时刻表状态（恢复上线 / 返还写入者）；重复处置返回 `409`。
- 页面：`admin-detail.html` 底部的「错误报告」卡片逐条显示提交时间、报告人、内容与状态
  （`open` 待处理 / `handled` 已处理 / `resolved` 已处置）；`admin-reports.html` 集中按状态筛选并处置。
- 若该表或 `RESOLVED*` 列尚未创建，GET 接口**不返回 500**，而是 200 + 空列表 + `note`，页面显示
  「暂无错误报告（错误报告查询失败…）」，避免整块页面报错。

## 测试

车辆审核测试使用 Node 22.13+ 内置的 `node:sqlite`，通过环境变量 `VEHICLE_MIGRATION` 指向主站仓库的 `migrations/information/0001_vehicle.sql`：

```bash
VEHICLE_MIGRATION=../mlttc/migrations/information/0001_vehicle.sql node --test tests/admin-vehicles.test.mjs
```

覆盖登录与角色、待审核分页、单条详情接口、字段分组完整性、鉴权与角色变更、同源/Content-Type/方法校验、通过/驳回与冲突、已审核列表包含驳回记录及提交人/审核人名称。
