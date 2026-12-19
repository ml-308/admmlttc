# admmlttc

MLTTC 管理员站点（Cloudflare Pages + D1 + KV）。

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
  _lib/               公共模块：response / password / request-auth / rate-limit
  api/                接口：admin-login、admin、admin-users、admin-reports、profile、timetable-D1、test
src/            前端脚本
  core/auth.js        管理端会话与 JWT
  utils/              toast（轻提示）、role（身份文案）
  pages/              各页面脚本（admin / admin-users / admin-review / admin-detail / admin-edit）
style/          样式：main / index / timetable / timetable-detail
lib/ui/         自定义元素（hcw-button 等，Shadow DOM）
```

## 请求限制（防请求过多）

由 `functions/_middleware.js` 统一实施：按客户端 IP 计数（存 KV `mlttckv`），超限返回 `429`，响应体
`{ success: false, error, message, retryAfter }` 并带 `Retry-After` 头。

| 范围 | 额度 |
| --- | --- |
| `/api/admin-login` | 5 分钟 10 次（防暴力破解） |
| 其他 `/api/*` | 1 分钟 120 次 |
| 页面导航（HTML 文档） | 1 分钟 120 次 |
| 静态资源（css/js/图片/字体） | 不限制，避免每个资源请求都产生 KV 写入 |

- 另有接口级限流：`GET /api/timetable-D1?id=` 为 1 分钟 30 次。
- 调整额度：修改 `functions/_middleware.js` 的 `pickLimit()`（或接口内的 `checkRateLimit()` 参数）。
- 公共实现：`functions/_lib/rate-limit.js`；未绑定 KV 或 KV 异常时**自动放行**，保证站点可用性。

## 车辆审核（v1.6.2）

管理首页的「车辆审核」可查看待审核车辆资料，支持通过发布与驳回。管理员（`USER.adm` 为 `adm`）和站长（`STATION`）均可查看待审与已审核车辆，并通过或驳回待审记录。管理站的 `mlttcd` 绑定使用主站的 D1 数据库及 `VEHICLE` 表。

- `GET /api/admin-vehicles` 返回 `{ items, next }`。用 `after` 传入上页返回的 12 位游标继续读取。
- `PATCH /api/admin-vehicles` 接受 `{ id, decision }`，其中 `decision` 为 `approve` 或 `reject`。记录已处理或不存在时返回 `409`。
- 两种请求均使用管理站 Bearer 令牌，审核写入需要同源 JSON 请求。

## 错误报告（v1.4.0）

主站的时刻表详情页新增「错误报告」入口，用户提交的错误说明写入 D1 表 `TIMETABLE_REPORT`
（建表 SQL 在**主站仓库** `functions/TIMETABLE_REPORT.sql`，需在 D1 控制台执行一次）。
本仓库负责查看：

- 接口：`GET /api/admin-reports?id=<时刻表ID>`，需 `Authorization: Bearer <管理员 JWT>` 且
  `payload.role === 'admin'`；返回 `{ success, reports: [{ ID, EMAIL, CONTENT, STATUS, WRITETIME }] }`
  （按 `WRITETIME` 倒序，最多 100 条）。
- 页面：`admin-detail.html` 底部的「错误报告」卡片，逐条显示提交时间、报告人、内容与状态
  （`open` 待处理 / `handled` 已处理）。没有报告时显示空态。
- 若该表尚未创建，接口**不返回 500**，而是 200 + 空列表 + `note`，页面显示
  「暂无错误报告（错误报告查询失败…）」，避免整块页面报错。
