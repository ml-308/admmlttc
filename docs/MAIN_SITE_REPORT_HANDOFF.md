# 主站交接：审核后向反馈用户展示处理结果

## 目标

车辆资料问题反馈和时刻表错误报告均须先由管理员逐条审核。管理员记录审核结论与面向用户的说明后，主站仅向对应反馈提交者展示结果。报告处理不得自动修改车辆或时刻表资料；资料修正仍走各自的编辑、审核流程。

## 管理站当前行为

管理站分支 `inf-test`：

- 车辆反馈查询：`GET /api/admin-vehicles?scope=reports&status=open|resolved|all&after=...&limit=...`。身份为管理站 Bearer 管理员 JWT；未处理项默认 `open`。
- 车辆反馈审核：`PATCH /api/admin-vehicles` JSON：`{ "action":"resolve-report", "reportId": 123, "decision":"verified"|"not-actionable", "note":"..." }`。同源请求、管理员审核权限；服务端用 JWT 对应的用户 ID 写 `RESOLVEDBY`，用服务器时间写 `RESOLVEDTIME`，状态由 `open` 条件更新到 `resolved`。结果说明写入 `RESOLVENOTE`，最多 500 字；并发或重复审核返回 409。
- 时刻表反馈查询：`GET /api/admin-reports?status=open|resolved|all`。
- 时刻表反馈逐条审核：`POST /api/admin-reports` JSON：`{ "reportId": 123, "action":"review-report", "decision":"verified"|"not-actionable", "note":"..." }`。仅将该条 `TIMETABLE_REPORT` 从 `open` 条件更新为 `resolved`，写入管理员、时间、`RESOLUTION` 与 `RESOLVENOTE`；不会修改 `TIMETABLE`。
- 页面采用文本节点展示反馈和审核说明，不把用户内容作为 HTML 执行。
- 已处理记录在清理逻辑运行时，超过处理时间 3 天会被删除。因此主站应在该窗口内展示结果。

现有「恢复上线 / 返还时刻表写入者」按钮仍是独立的时刻表审核操作，会按既有逻辑更新时刻表并关闭相关待处理报告。不要把它们当作单条反馈的审核分发操作。

## 主站必须实现的收件箱 API

### 时刻表反馈

在主站新增登录用户接口，例如 `GET /api/my-report-results`：

- 先调用主站 `requireUser(request, env)`，报告身份只从验证后的 `payload.email` 获取；不得接受 query/body 中的 email、userId。
- 查 `TIMETABLE_REPORT` 中 `EMAIL = 当前用户邮箱 AND STATUS = 'resolved'` 的记录，按 `RESOLVEDTIME DESC, ID DESC` 排序。
- 仅返回白名单字段：`id, timetableId, content, writeTime, resolution, resolveNote, resolvedTime`，必要时 LEFT JOIN `TIMETABLE` 返回城市/线路；关联资料已删除时仍返回反馈。
- 返回 `Cache-Control: no-store`。使用服务端分页，page size 20、硬上限 100、稳定且校验过的 `(RESOLVEDTIME, ID)` 游标。

### 车辆反馈

同一接口可返回 `vehicleReports`，或独立 `GET /api/my-vehicle-report-results`：

- 先 `requireUser()`，使用认证 payload 的用户 ID（数值化并校验）。
- 查询 `VEHICLE_REPORT.USER_ID = 当前用户ID AND STATUS = 'resolved'`。
- 白名单字段：`id, vehicleId, content, writeTime, resolvedTime, resolveNote`；可 LEFT JOIN `VEHICLE` 返回必要摘要，不能因车辆已删除而丢失反馈。
- 同样使用 no-store 和稳定服务端分页。

两类结果应显示「管理员审核结果」和说明文本，区分 `verified` 与 `not-actionable`，避免让用户误以为报告必定导致资料已修改。无结果、加载失败、分页状态均需明确展示；内容按纯文本渲染（textContent）。

## D1 核对和部署

两张表都在 Pages 的 `mlttcd` D1 binding 指向的数据库中：

- `TIMETABLE_REPORT`：确认主站 `functions/TIMETABLE_REPORT.sql` 已执行，并具备 `RESOLVEDBY`, `RESOLVEDTIME`, `RESOLUTION`, `RESOLVENOTE`。
- `VEHICLE_REPORT`：执行 `migrations/information/0002_vehicle_report.sql`，确认具备 `STATUS`, `RESOLVEDBY`, `RESOLVEDTIME`, `RESOLVENOTE`。

可以执行 `PRAGMA table_info(TIMETABLE_REPORT);` 和 `PRAGMA table_info(VEHICLE_REPORT);` 核对列。

## 安全与验收

- 未登录 401；普通用户不能调用管理站审核写接口（403）。主站收件箱始终只返回当前认证用户的数据。
- 管理端传入的 userId/email 不作为审核身份；审核人由管理员 JWT 导出。
- 重复/并发审核只能成功一次；已处理反馈不能被覆盖。
- 审核反馈不自动改变 `VEHICLE.PASS` 或 `TIMETABLE.PASS/BACK`。
- 用户 A 无法读取用户 B 的审核结果；HTML payload 不执行；响应不缓存。
- 3 天清理由管理站现有反馈列表请求触发，不是精确时刻的后台 Cron；若要求保证删除时限，需另外部署定时 Worker/Trigger。
