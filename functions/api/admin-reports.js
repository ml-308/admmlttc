/**
 * functions/api/admin-reports.js
 * ─────────────────────────────────────────────────────────────
 * 管理端接口：错误报告（TIMETABLE_REPORT）
 *
 * 路由一览：
 *   GET  /api/admin-reports?id=<时刻表ID>              查某条时刻表的历史报告（原有行为，逻辑未改动）
 *   GET  /api/admin-reports?status=open|resolved|all   列出全部报告（缺省 all，最多 200 条）
 *   POST /api/admin-reports                            处置报告：恢复上线 / 返还写入者
 *
 * 鉴权：请求头 `Authorization: Bearer <管理员 JWT>`，payload.role 必须为 'admin'
 * （校验逻辑见 `../_lib/auth-guard.js` 的 `requireAdmin`）。
 *
 * 兼容性：TIMETABLE_REPORT 表由主站仓库建表；若主站 SQL 尚未执行（或尚未补上
 * RESOLVEDBY / RESOLVEDTIME / RESOLUTION / RESOLVENOTE 四列），查询会抛错，
 * 此时返回 200 + 空列表 + note，避免管理页整块崩掉。
 *
 * D1 往返次数：GET 1 次（id 模式 / 列表模式各自单条查询，无可合并处）；
 * POST 2 次（1 次 SELECT 定位 TID + 1 次 batch 两条 UPDATE）。
 * SELECT 无法并入 batch：404「报告不存在」与 500「错误报告表不可用」这两条
 * 文案只靠独立执行的 SELECT 才能区分，合并会让错误文案随语句归属漂移。
 */
import { requireAdmin } from '../_lib/auth-guard';
import { cleanupResolvedReports } from '../_lib/cleanup-resolved-reports.js';
import { json, jsonError } from '../_lib/response';

/** 时刻表 ID 长度上限（与 ?id= 契约一致：≤20 字符） */
const MAX_ID_LENGTH = 20;

/** 列表模式单次最多返回的报告条数 */
const LIST_LIMIT = 200;

/** 列表模式允许的 status 取值（缺省 all） */
const ALLOWED_STATUS = ['open', 'resolved', 'all'];

export async function onRequestGet({ request, env }) {
  try {
    // ── 鉴权（Bearer + JWT + role === 'admin'）─────────────
    const auth = await requireAdmin(request, env);
    if (!auth.ok) return auth.response;
    await cleanupResolvedReports(env.mlttcd);

    // ── 参数分流：带 id 走旧行为，否则走「列全部报告」──
    const url = new URL(request.url);
    const id = (url.searchParams.get('id') || '').trim();

    // ── 1a. 原有行为：按时刻表 ID 查该条记录的历史报告 ─────
    if (id) {
      if (id.length > MAX_ID_LENGTH) {
        return jsonError('参数非法：缺少或非法的时刻表ID', 400);
      }

      try {
        const { results } = await env.mlttcd.prepare(
          `SELECT ID, EMAIL, CONTENT, STATUS, WRITETIME
           FROM TIMETABLE_REPORT
           WHERE TID = ?
           ORDER BY WRITETIME DESC
           LIMIT 100`
        ).bind(id).all();

        return json({ success: true, reports: results || [] }, 200);
      } catch (queryErr) {
        // 表不存在（主站建表 SQL 未执行）或列结构不符：降级为空列表，不让页面报错
        console.warn('查询错误报告失败（TIMETABLE_REPORT 可能尚未创建）:', queryErr);
        return json({
          success: true,
          reports: [],
          note: '错误报告查询失败，TIMETABLE_REPORT 表可能尚未创建'
        }, 200);
      }
    }

    // ── 1b. 新增行为：列出全部报告（?status=open|resolved|all，缺省 all）──
    const status = (url.searchParams.get('status') || 'all').trim().toLowerCase();
    if (!ALLOWED_STATUS.includes(status)) {
      return jsonError('参数非法：status 只能为 open / resolved / all', 400);
    }

    try {
      // TIMETABLE_REPORT 的四个 RESOLVED* 列由主站侧建表/加列 SQL 提供；
      // CITY / WAY / START 直接取别名，END 是 SQLite 关键字，加双引号避免解析歧义
      // （结果列名仍为 END，与契约逐字一致）。
      const stmt = env.mlttcd.prepare(
        `SELECT r.ID, r.TID, r.EMAIL, r.CONTENT, r.STATUS, r.WRITETIME,
                r.RESOLVEDBY, r.RESOLVEDTIME, r.RESOLUTION, r.RESOLVENOTE,
                t.CITY, t.WAY, t.START, t."END",
                u.NAME AS WRITER_NAME
         FROM TIMETABLE_REPORT r
         LEFT JOIN TIMETABLE t ON t.ID = r.TID
         LEFT JOIN USER u ON u.EMAIL = t.WRITER
         ${status === 'all' ? '' : "WHERE r.STATUS = ?"}
         ORDER BY r.WRITETIME DESC
         LIMIT ${LIST_LIMIT}`
      );

      // 'all' 不带 WHERE，无需绑定参数；open / resolved 绑定状态值
      const { results } = await (status === 'all' ? stmt : stmt.bind(status)).all();

      return json({ success: true, reports: results || [] }, 200);
    } catch (queryErr) {
      console.warn('查询错误报告列表失败（TIMETABLE_REPORT 表或 RESOLVED* 列可能尚未创建）:', queryErr);
      return json({
        success: true,
        reports: [],
        note: '错误报告列表查询失败，TIMETABLE_REPORT 表或其 RESOLVED* 列可能尚未创建'
      }, 200);
    }
  } catch (err) {
    // 其余异常（如 D1 绑定缺失）：按契约返回 500
    console.error('查询错误报告接口异常:', err);
    return jsonError('服务器内部错误', 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    // ── 鉴权（Bearer + JWT + role === 'admin'）─────────────
    const auth = await requireAdmin(request, env);
    if (!auth.ok) return auth.response;

    // ── 参数校验 ──────────────────────────────────────────
    const body = await request.json().catch(() => null);
    if (!body) {
      return jsonError('无效的请求数据', 400);
    }

    const rawReportId = body.reportId;
    if (rawReportId === undefined || rawReportId === null || String(rawReportId).trim() === '') {
      return jsonError('参数非法：缺少报告ID', 400);
    }
    // 报告 ID 是 INTEGER 主键：数字（或纯数字字符串）按数字绑定，其余按字符串绑定
    // （绑定后查不到记录，走下面的 404 分支）
    const reportId = Number.isInteger(Number(rawReportId))
      ? Number(rawReportId)
      : String(rawReportId).trim();

    const action = body.action;
    if (action === 'review-report') {
      if (!['verified', 'not-actionable', 'approved', 'needs-changes'].includes(body.decision)) {
        return jsonError('反馈审核结论无效', 400);
      }
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      if (note.length > 500) return jsonError('处理说明不能超过 500 字', 400);
      const reviewer = auth.payload.email || '管理员';
      const resolvedTime = new Date().toISOString();
      const report = await env.mlttcd.prepare('SELECT TID, RESOLUTION FROM TIMETABLE_REPORT WHERE ID = ? AND STATUS = \'open\' AND COALESCE(RESOLUTION, \'\') IN (\'\', \'returned\', \'author-resubmitted\')')
        .bind(reportId).first();
      if (!report) return jsonError('反馈已审核或不存在', 409);
      if (['approved', 'needs-changes'].includes(body.decision)) {
        if (report.RESOLUTION !== 'author-resubmitted') return jsonError('该反馈尚未等待作者修改后复核', 409);
        if (body.decision === 'needs-changes') {
          const [timetableResult, reportResult] = await env.mlttcd.batch([
            env.mlttcd.prepare(`UPDATE TIMETABLE SET PASS = 0, BACK = 1, PASSER = ? WHERE ID = ? AND PASS = 0`)
              .bind(reviewer, report.TID),
            env.mlttcd.prepare(`UPDATE TIMETABLE_REPORT SET RESOLUTION = 'returned', RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLVENOTE = ?
              WHERE ID = ? AND STATUS = 'open' AND RESOLUTION = 'author-resubmitted'
                AND EXISTS (SELECT 1 FROM TIMETABLE WHERE ID = ? AND PASS = 0 AND BACK = 1 AND PASSER = ?)`)
              .bind(reviewer, resolvedTime, note || '修改仍需完善，请根据说明再次修改', reportId, report.TID, reviewer),
          ]);
          if (!timetableResult?.meta?.changes || !reportResult?.meta?.changes) return jsonError('时刻表或反馈状态已变化，请刷新后重试', 409);
          return json({ success: true, status: 'open', resolution: 'returned', resolvedTime });
        }
        if (body.decision === 'approved') {
          const [timetableResult, reportResult] = await env.mlttcd.batch([
            env.mlttcd.prepare(`UPDATE TIMETABLE SET PASS = 1, BACK = 0, PASSER = ?
              WHERE ID = ? AND PASS = 0 AND BACK = 1
                AND EXISTS (SELECT 1 FROM TIMETABLE_REPORT WHERE ID = ? AND STATUS = 'open' AND RESOLUTION = 'author-resubmitted')`)
              .bind(reviewer, report.TID, reportId),
            env.mlttcd.prepare(`UPDATE TIMETABLE_REPORT SET STATUS = 'resolved', RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLUTION = 'corrected', RESOLVENOTE = ?
              WHERE ID = ? AND STATUS = 'open' AND RESOLUTION = 'author-resubmitted'
                AND EXISTS (SELECT 1 FROM TIMETABLE WHERE ID = ? AND PASS = 1 AND BACK = 0 AND PASSER = ?)`)
              .bind(reviewer, resolvedTime, note || '作者已完成修改，时刻表复核通过并已上线', reportId, report.TID, reviewer),
          ]);
          if (!timetableResult?.meta?.changes || !reportResult?.meta?.changes) return jsonError('时刻表或反馈状态已变化，请刷新后重试', 409);
          return json({ success: true, status: 'resolved', resolution: 'corrected', resolvedTime });
        }
        if (body.decision !== 'verified') return jsonError('该审核结论不适用于当前状态', 400);
      const resolutionNote = note || '管理员已核实错误，时刻表已下架并返还作者修改';
        const [timetableResult, reportResult] = await env.mlttcd.batch([
          env.mlttcd.prepare(`UPDATE TIMETABLE SET PASS = 0, BACK = 1, PASSER = ?
            WHERE ID = ? AND PASS = 1
              AND EXISTS (SELECT 1 FROM TIMETABLE_REPORT WHERE ID = ? AND STATUS = 'open' AND COALESCE(RESOLUTION, '') = '')`)
            .bind(reviewer, report.TID, reportId),
          env.mlttcd.prepare(`UPDATE TIMETABLE_REPORT SET RESOLUTION = 'returned', RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLVENOTE = ?
            WHERE ID = ? AND STATUS = 'open' AND COALESCE(RESOLUTION, '') = ''
              AND EXISTS (SELECT 1 FROM TIMETABLE WHERE ID = ? AND PASS = 0 AND BACK = 1 AND PASSER = ?)`)
            .bind(reviewer, resolvedTime, resolutionNote, reportId, report.TID, reviewer),
        ]);
        if (!timetableResult?.meta?.changes || !reportResult?.meta?.changes) return jsonError('时刻表或反馈状态已变化，请刷新后重试', 409);
        return json({ success: true, status: 'open', resolution: 'returned', resolvedTime });
      }
      const { meta } = await env.mlttcd.prepare(`UPDATE TIMETABLE_REPORT
        SET STATUS = 'resolved', RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLUTION = 'not-actionable', RESOLVENOTE = ?
        WHERE ID = ? AND STATUS = 'open' AND COALESCE(RESOLUTION, '') IN ('', 'author-resubmitted')`)
        .bind(reviewer, resolvedTime, note || '管理员核实后未发现需要修改的问题', reportId).run();
      return meta.changes === 1 ? json({ success: true, status: 'resolved', resolution: 'not-actionable', resolvedTime })
        : jsonError('反馈已审核或不存在', 409);
    }
    if (action !== 'restore' && action !== 'return') {
      return jsonError('参数非法：action 只能为 restore 或 return', 400);
    }

    // 留言：非字符串或纯空白一律视为未填写 → 写 NULL
    const note = (typeof body.note === 'string' && body.note.trim()) ? body.note.trim() : null;

    // 处理人一律取 JWT 里的管理员邮箱（不信任请求体）
    const adminEmail = auth.payload.email || '管理员';
    const resolution = action === 'restore' ? 'restored' : 'returned';
    const resolvedTime = new Date().toISOString();

    // ── 4. 先按 reportId 查出该报告所属的时刻表 ID ─────────
    let report;
    try {
      report = await env.mlttcd.prepare(
        'SELECT ID, TID FROM TIMETABLE_REPORT WHERE ID = ?'
      ).bind(reportId).first();
    } catch (queryErr) {
      // 表不存在属于「服务端数据缺失」，这里不降级为 200：管理操作必须给出失败反馈
      console.warn('查询报告失败（TIMETABLE_REPORT 可能尚未创建）:', queryErr);
      return jsonError('错误报告表不可用，无法处置（TIMETABLE_REPORT 可能尚未创建）', 500);
    }

    if (!report) {
      return jsonError('报告不存在', 404);
    }

    // ── 5. 两种处置动作对应的 TIMETABLE 更新 ───────────────
    //     与 functions/api/admin.js 的「通过 / 驳回」语句逐字一致：
    //       通过 → restore（恢复上线）：PASS = 1, PASSER = ?, BACK = 0
    //       驳回 → return（返还写入者）：PASS = 0, BACK = 1, PASSER = ?
    // ── 5. 关闭报告：仅在关联时刻表存在且目标报告仍待处理时执行 ──
    const reportSql = `UPDATE TIMETABLE_REPORT
       SET STATUS = 'resolved', RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLUTION = ?, RESOLVENOTE = ?
       WHERE TID = ? AND STATUS = 'open'
         AND EXISTS (SELECT 1 FROM TIMETABLE_REPORT WHERE ID = ? AND TID = ? AND STATUS = 'open')
         AND EXISTS (SELECT 1 FROM TIMETABLE WHERE ID = ?)`;

    const timetableSql = action === 'restore'
      ? `UPDATE TIMETABLE SET PASS = 1, PASSER = ?, BACK = 0
         WHERE ID = ? AND EXISTS (
           SELECT 1 FROM TIMETABLE_REPORT
           WHERE ID = ? AND TID = ? AND STATUS = 'resolved' AND RESOLVEDBY = ? AND RESOLVEDTIME = ?
         )`
      : `UPDATE TIMETABLE SET PASS = 0, BACK = 1, PASSER = ?
         WHERE ID = ? AND EXISTS (
           SELECT 1 FROM TIMETABLE_REPORT
           WHERE ID = ? AND TID = ? AND STATUS = 'resolved' AND RESOLVEDBY = ? AND RESOLVEDTIME = ?
         )`;

    // D1 batch 顺序执行且整体原子：报告关闭先验证时刻表存在，时刻表更新再验证
    // 本次请求写入的报告状态、处理人和时间，避免零行更新导致报告与时刻表单边改变。
    const [reportResult, timetableResult] = await env.mlttcd.batch([
      env.mlttcd.prepare(reportSql).bind(adminEmail, resolvedTime, resolution, note, report.TID, reportId, report.TID, report.TID),
      env.mlttcd.prepare(timetableSql).bind(adminEmail, report.TID, reportId, report.TID, adminEmail, resolvedTime)
    ]);

    const resolved = (reportResult && reportResult.meta && typeof reportResult.meta.changes === 'number')
      ? reportResult.meta.changes
      : 0;

    if (resolved === 0 || !timetableResult?.meta || timetableResult.meta.changes === 0) return jsonError('报告已被处理或时刻表不存在', 409);

    return json({ success: true, resolved }, 200);
  } catch (err) {
    console.error('处置错误报告接口异常:', err);
    return jsonError('服务器内部错误', 500);
  }
}
