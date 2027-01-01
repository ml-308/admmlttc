# 主站交接：车辆与时刻表错误反馈闭环

## 目标工作流

```text
用户提交反馈
  → 管理端待审核
  → 管理员核实
  → 确认为错误：对应资料下架/设为待审核，通知作者修改
  → 作者主页显示待修改反馈，作者修改后重新提交
  → 管理员复核作者提交的资料
  → 通过并上线：向原反馈用户显示“问题已修正”结果
  → 反馈完成满 3 天后由管理端清理
```

若核实后不需要修改，管理员可将反馈标记为不采纳，并记录理由；不会改变资料状态。反馈处理本身不直接改车辆资料字段/时刻表内容。

## 管理端已实现契约

### 时刻表报告

- 查询：`GET /api/admin-reports?status=open|resolved|all`，Bearer 管理员 JWT。
- 管理员逐条审核：`POST /api/admin-reports`：
  - `{reportId, action:'review-report', decision:'verified', note?}`：核实为真后，原子更新时刻表为 `PASS=0, BACK=1` 并标记反馈 `RESOLUTION='returned'`，保持 `STATUS='open'`，记录管理员/时间/说明。作者收到修改提醒。
  - 作者修改后返回管理端复核：同一 reportId 再提交 `decision:'verified'`，要求该报告处于 `RESOLUTION='author-resubmitted'`，原子将时刻表设 `PASS=1, BACK=0`，反馈变 `STATUS='resolved', RESOLUTION='corrected'`。
  - `decision:'not-actionable'`：报告变 `STATUS='resolved', RESOLUTION='not-actionable'`，不修改时刻表。
- 主站当前 `functions/api/timetable-D1.js` 会把作者修改后的报告直接写成 `STATUS='resolved'`，与新闭环不兼容。必须改为保持 `STATUS='open'`，仅将 `RESOLUTION` 从 `returned` 更新为 `author-resubmitted`；管理员复核前不得视为完成。
- 管理端旧“恢复上线/返还作者”动作仍是独立的时刻表审核动作；新反馈闭环使用上面的 `review-report` 动作。

### 车辆报告

- 查询：`GET /api/admin-vehicles?scope=reports&status=open|resolved|all&limit=20&after=...`。
- 管理员逐条审核：`PATCH /api/admin-vehicles` JSON `{action:'resolve-report',reportId,decision:'verified'|'not-actionable',note?}`。
- `verified` 首次核实：把已上线车辆 `PASS=1` 改为 `PASS=0`（待管理员复核），并写报告 `RESOLUTION='verified', WORKFLOW_STATUS='author-action'`；报告仍 `STATUS='open'`。处理人/时间/说明由服务端写。
- 作者改车应保持既有安全约束：只允许作者修改自己的车辆，更新内容后重置为 `PASS=0`，同时把关联的 `WORKFLOW_STATUS='author-action'` 反馈改为 `author-resubmitted`，仍保留 open。
- 管理员审核车辆通过后，关联 `author-resubmitted` 反馈改为 `STATUS='resolved', WORKFLOW_STATUS='completed'`。该处理表示修正已上线，可通知原反馈者。
- `not-actionable` 标记为 `STATUS='resolved', WORKFLOW_STATUS='dismissed'`，不改变车辆。

## 当前管理端代码需要满足的状态迁移

`TIMETABLE_REPORT`：

| 当前 | 动作 | 下一状态 | 资料状态 |
|---|---|---|---|
| `open`, 空 resolution | 核实错误 | `open/returned` | 时刻表下架 `PASS=0, BACK=1` |
| `open/returned` | 作者重新提交 | `open/author-resubmitted` | 待审核 |
| `open/author-resubmitted` | 管理员复核通过 | `resolved/corrected` | 时刻表上线 `PASS=1, BACK=0` |
| `open`, 空 resolution | 不采纳 | `resolved/not-actionable` | 不变 |

`VEHICLE_REPORT` 使用 `STATUS` 表示反馈是否结束，`WORKFLOW_STATUS` 表示作者/审核工作流：

`pending-review → author-action → author-resubmitted → completed`，或 `pending-review → dismissed`。

## 主站必须实现 / 调整

### 1. D1 schema migration

主站需新增迁移，并在 Pages `mlttcd` 指向的同一个 D1 数据库执行。

- `VEHICLE_REPORT`：加 `WORKFLOW_STATUS TEXT NOT NULL DEFAULT 'pending-review'`（允许值 pending-review/author-action/author-resubmitted/completed/dismissed）。不要把这些值塞进现有 `RESOLUTION` 列：主站 `0004_vehicle_report_resolution.sql` 的 CHECK 只允许 `verified` / `not-actionable`。
- `TIMETABLE_REPORT`：无需新增状态列；`STATUS` 保持 open/resolved，`RESOLUTION` 用 returned/author-resubmitted/corrected/not-actionable。作者重新提交阶段必须保持 open。
- 增加按 owner/status 的索引（按 D1 查询计划评估），旧记录设为 pending-review。

### 2. 用户主页通知和报告人结果收件箱

**作者的时刻表主页** `GET /api/report?mine=1`：从认证 Cookie/JWT 邮箱查自己 `RESOLUTION='returned'`（作者待修改）和 `RESOLUTION='author-resubmitted'`（本人已提交、待管理员复核）的反馈，返回作者修改提示及管理员说明。报告不能按请求传入的 email/userId 查。

**作者的车辆主页** `GET /api/information-D1?scope=mine`：在本人 reports 中返回 `workflowStatus`、`resolution`、`resolveNote`、`resolvedTime`；按认证用户 ID 查询。将关联反馈 `workflowStatus='author-action'` 渲染为待修正提醒，将 `author-resubmitted` 渲染为待复核。

**反馈提交者收件箱**：新增/扩展经过 `requireUser()` 认证的查询，使每条原反馈用户能看到自己的处理结果：
- 时刻表报告以 `TIMETABLE_REPORT.EMAIL = JWT email` 限定；车辆报告以 `VEHICLE_REPORT.USER_ID = JWT userId` 限定。
- 只返回完成结果（时刻表 `RESOLUTION IN ('corrected','not-actionable')`；车辆 `WORKFLOW_STATUS IN ('completed','dismissed')`），并白名单字段反馈正文、结果、说明、处理时间及必要资料摘要。
- 不接受 query/body 的 email/userId 作为主体，不返回其他人的报告；`Cache-Control: no-store`，分页游标稳定校验。
- UI 分别显示“问题已修正并上线”或“反馈未采纳”以及说明，纯文本渲染。主站管理反馈提交人和资料作者可能不是同一人，两类收件箱不能混用 owner 查询。

### 3. 时刻表作者改表逻辑

当前主站 `functions/api/timetable-D1.js` 在作者改表成功后会把关联报告从 returned 改为 author-resubmitted，且会把 STATUS 置为 resolved。**必须移除这次提前关闭**：保持 STATUS=open，只更新 RESOLUTION='author-resubmitted'、清理/更新作者阶段元数据。管理端复核通过后才改为 resolved/corrected；复核不通过则改回 returned，继续提醒作者。作者提交本身不能通知报告人问题已修复。

### 4. 车辆作者改表逻辑

主站 `functions/api/information-D1.js` 的 `updateOwnVehicle()` 目前没有推进车辆报告状态。需在成功写入车辆资料的同一 D1 batch 中，将该作者拥有的车辆相关 `VEHICLE_REPORT` 从 `WORKFLOW_STATUS='author-action'` 改为 `author-resubmitted`，反馈保持 `STATUS='open'`。保留 owner 条件、唯一性校验和 PASS=0，不允许客户端设审核状态。管理端 `decision='verified'` 在 author-resubmitted 阶段通过复核时将车辆置 PASS=1，并把相关反馈改为 completed。

### 5. 3 天清理

管理端清理器删除满足 resolved + 处理时间已满 3 天的时刻表/车辆记录。车辆只清理 `WORKFLOW_STATUS IN ('completed','dismissed')`，不能删仍等待作者修改或管理员复核的 open 反馈。当前 Pages Functions 清理由管理员读取反馈列表触发，不保证精确到期；若需要定时保证，配置 Cron Worker/Trigger。

## 安全与一致性要求

- 管理端写入必须从管理员 JWT 得到审核人，原子条件更新并检查 `meta.changes`，重复提交返回 409。
- 作者修改与管理员复核需防止并发覆盖；每次状态迁移均限制来源状态。
- 反馈核实只下架/重置审核状态，不改变业务字段；修正由作者提交，生产上线由管理员复核通过。
- 所有用户报告/管理员说明均按文本渲染，不拼接 HTML。
- 所有报告 API no-store；日志不记录报告正文、认证 token 或隐私字段。

## 验收流程

1. 用户 A 为已上线车辆/时刻表提交错误反馈；管理端只看到该反馈，报告人身份被安全保留。
2. 管理员核实：资料变为待审核/下架，作者 B 主页有待修改提示，反馈 A 仍是待处理。
3. B 修改并重新提交；作者提示变为待复核，资料不得上线。
4. 管理员复核通过；资料恢复上线，反馈记录为 completed/corrected。
5. A 的本人反馈列表看到修正已上线提示；其他用户查不到该记录。
6. 未采纳分支不改资料，反馈用户收到未采纳及原因。
7. 完成 3 天后记录按清理策略删除；未完成记录保留。
