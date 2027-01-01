# 车辆审核权限确认

> 日期：2026-12-19  
> 结论：**管理员（USER.adm = adm）和站长（USER.adm = STATION）都可以登录管理站并审核车辆信息。**

## 代码路径

1. 登录角色准入：[functions/api/admin-login.js](../functions/api/admin-login.js) 的 `ADMIN_ROLES = ['adm', 'station']`，校验时统一 `trim().toLowerCase()`，所以 `adm` 和 `STATION` 都会登录成功并签发 `role: 'admin'` 的 JWT。
2. 登录后实时复核：[functions/_lib/auth-guard.js](../functions/_lib/auth-guard.js) 把数据库当前角色映射为：
   - `adm` / `admin` → `['admin']`
   - `station` → `['admin', 'vehicle-review']`
3. 车辆审核接口：[functions/api/admin-vehicles.js](../functions/api/admin-vehicles.js) 使用 `requireAdmin(..., ['admin', VEHICLE_REVIEW_ROLE])`，并通过 [lib/vehicle-review.mjs](../lib/vehicle-review.mjs) 的 `canReviewVehicles()` 再次确认当前 `adm` 属于 `['adm', 'station']`。
4. 前端入口：[src/pages/admin-vehicles.js](../src/pages/admin-vehicles.js) 的页面守卫允许 `['admin', 'vehicle-review']`；管理员和站长登录拿到的 JWT 角色都是 `admin`，因此都能进入车辆审核页。

## 远程 D1 只读核对

`npx wrangler d1 execute mlttcd1 --remote` 查询 `user` 表当前具备审核权限的账号数量：

| 数据库角色（归一化后） | 账号数 |
| --- | --- |
| adm | 4 |
| station | 1 |

## 回归测试

本次新增用例 `both administrator and station accounts can review vehicles`：

- 管理员令牌（用户 1，`adm`）与站长令牌（用户 3，`STATION`）均能读取待审核列表和已审核列表；
- 管理员可通过车辆 `000000000006`（`PASS=1`、`PASSER=1`）；
- 站长可驳回车辆 `000000000007`（`PASS=-1`、`PASSER=3`）；
- 已审核列表分别显示审核人 `user1` / `user3`。

运行结果：`tests/admin-vehicles.test.mjs` **6 项全部通过**（含原有的非管理员、角色变更拒绝用例）。

## 说明

- 本次仅补充回归测试与确认文档，没有修改业务代码，也没有对 D1 做任何写入。
- 线上需部署此前修复后，驳回记录展示和人员昵称等改进才会生效；角色权限本身在现有代码中已允许两类账号审核。
