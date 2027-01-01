# 已知问题与车辆审核修复说明

> 日期：2026-12-19  
> 仓库：`D:\mlttc\admmlttc`（`main`，基线 `582e295`）  
> 说明：本次修复尚未提交 Git，也未改动 Cloudflare 线上部署或 D1 数据。

## 1. 读取 wrangler / D1 的结果

- 使用 `npx wrangler whoami` 确认本机已登录 Cloudflare，并列出 Pages 项目：`admmlttc`（`admin.mlttc.bond`）与 `mlttc`（`mlttc.bond`）。
- 从主站生成配置确认绑定关系：
  - D1 绑定 `mlttcd` → 数据库 `mlttcd1`（ID `8c47d03b-dbcd-4b15-accf-cbdcfb493c36`）
  - KV 绑定 `mlttckv`（ID `9474efed0cc9461085458e1c484d06eb`）
- 以只读方式查询远程 D1：
  - `VEHICLE` 表结构与主站迁移 `migrations/information/0001_vehicle.sql` 一致（包含生成列 `PLATE`、`PASS/PASSER/PASSTIME` 约束及唯一索引）。
  - 车辆表当前只有 **1 条待审核记录**（`PASS=0`，`PASSER/PASSTIME` 为空），已通过 0 条、已驳回 0 条。
  - `USER` 表存在可用的管理员/站长账号（`adm`/`STATION`）；`TIMETABLE_REPORT` 已具备 `RESOLVED*` 四列。
  - 使用本次新增的关联查询在远程 D1 上验证通过：待审核记录能关联到提交人昵称。
- 本次没有对 D1 执行 INSERT / UPDATE / DELETE，待审核车辆保持原状态。

## 2. 已修复问题

### 2.1 已知问题

| 问题 | 修复 |
| --- | --- |
| 未登录/退出跳转到不存在的 `/admin-login.html` | `src/core/auth.js` 默认登录页改为 `/index.html`；`admin-review.js`、`admin-users.js`、`admin-reports.js` 的退出跳转同步修改 |
| README 限流说明与代码不一致 | README 改为当前实际规则：仅登录接口和写方法限流；删除详情接口 30 次/分钟的过期说明；同步 `functions/_lib/rate-limit.js` 注释 |
| README 目录树缺少接口/页面/测试文件 | 补齐 `admin-stats`、`admin-vehicles`、`admin-reports`、`tests/`、`style/admin-vehicles.css` 等；错误报告章节同步现有接口与页面 |
| `admin-edit.html` 没有入口 | `admin-detail.html` 增加「修改时刻表」按钮，`admin-detail.js` 跳转到 `/admin-edit.html?id=...` |
| 测试断言与登录实现不一致 | 登录失败（密码、管理员令牌、非管理员角色）统一断言为 `401`；角色变更/降权统一断言为 `401`；`vehicle-review` 旧角色保留 `403` 场景 |
| 未引用的模块 | 删除 `functions/_lib/request-auth.js`、`lib/ui/elementring.mjs`；`functions/auth.js` 的 Cookie 辅助函数仍保留但未启用 |

### 2.2 车辆信息审核

| 问题 | 修复 |
| --- | --- |
| 被驳回车辆（`PASS=-1`）从后台完全消失，无法审计 | `GET /api/admin-vehicles?scope=reviewed` 改为 `PASS IN (1, -1)`；已审核列表显示审核结果徽标（已通过 / 已驳回） |
| 提交人/审核人只显示数字 ID，无法辨认 | 接口关联 `USER` 表返回 `writerName`（待审/已审）、`passerName`（已审）；前端显示「昵称（ID …）」，无昵称时回退 ID |
| `hcw-button` 的 `disabled` 只改变外观，点击监听仍会触发 | `lib/ui/init.mjs` 为 `hcw-button` 增加禁用态点击拦截（构造阶段优先注册捕获监听），修复审核按钮、加载按钮的禁用语义 |

## 3. 验证结果

1. **自动测试**：`VEHICLE_MIGRATION=... node --test tests/admin-vehicles.test.mjs`，5 项全部通过：
   - 登录与角色标签（含统一 401）；
   - 待审核分页、游标、字段与关联昵称；
   - 已审核列表同时包含已通过和已驳回记录；
   - 未授权/角色变更/旧角色拒绝；
   - 同源、Content-Type、方法校验以及通过/驳回写库与冲突。
2. **语法检查**：所有修改的 JS/MJS 文件通过 `node --check`。
3. **远程 D1**：待审核查询与已审核关联查询在 `mlttcd1 --remote` 上执行成功（只读）；未修改数据。
4. **本地浏览器 UI 验证**（模拟 D1/API 返回，使用与线上相同的车辆页面脚本）：
   - 已审核卡片同时显示「已通过」「已驳回」与状态徽标；
   - 待审核卡片展开后显示「提交人 测试站长（ID …）」；
   - 点击通过后队列完成并回到已审核列表，新记录显示审核人名称；
   - 禁用态 `hcw-button` 点击计数为 0，移除 `disabled` 后为 1。
5. **未执行**：没有部署到 Cloudflare Pages，没有在线上执行车辆通过/驳回，也没有修改管理员账号凭据。

## 4. 变更文件

- `README.md`
- `admin-detail.html`
- `functions/api/admin-vehicles.js`
- `functions/_lib/rate-limit.js`
- `functions/_lib/request-auth.js`（删除）
- `lib/ui/init.mjs`
- `lib/ui/elementring.mjs`（删除）
- `src/core/auth.js`
- `src/pages/admin-detail.js`
- `src/pages/admin-reports.js`
- `src/pages/admin-review.js`
- `src/pages/admin-users.js`
- `src/pages/admin-vehicles.js`
- `style/admin-vehicles.css`
- `tests/admin-vehicles.test.mjs`

## 5. 后续事项

- 线上 `admin.mlttc.bond` 需要部署本次修改后才会生效。
- 仓库仍未加入 `wrangler.toml` 与 D1 迁移 SQL；D1 目前通过 `wrangler d1 execute mlttcd1 --remote` 按数据库名访问（避开修改 Pages 部署配置的风险）。
- 线上 D1 中那条待审核车辆仍等待人工审核；如果它是测试数据，可在管理站「车辆审核」中处理。
