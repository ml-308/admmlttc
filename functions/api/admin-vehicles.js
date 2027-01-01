import { requireAdmin } from '../_lib/auth-guard.js';
import { cleanupResolvedReports } from '../_lib/cleanup-resolved-reports.js';
import { json, jsonError } from '../_lib/response.js';
import { canReviewVehicles, VEHICLE_REVIEW_ROLE } from '../../lib/vehicle-review.mjs';

const PAGE_SIZE = 20;
const ID_PATTERN = /^\d{12}$/;
const COLUMNS = `v.ID AS id, v.SELFNO AS selfNo, v.COMPANY AS company, v.BRANCH AS branch, v.MODEL AS model,
  v.OPERATIONSTATUS AS operationStatus, v.FUELTYPE AS fuelType, v.VIN AS vin, v.FACTORYNO AS factoryNo,
  v.VEHICLETYPE AS vehicleType, v.PLATE AS plate, v.PLATEREGION AS plateRegion, v.PLATEPREFIX AS platePrefix,
  v.PLATESUFFIX AS plateSuffix, v.ENGINE AS engine, v.MOTOR AS motor, v.BATTERY AS battery,
  v.TRANSMISSION AS transmission, v.AXLE AS axle, v.CHASSIS AS chassis, v.TIRE AS tire,
  v.SUSPENSION AS suspension, v.STEP AS step, v.AIRCONDITIONER AS airConditioner, v.DOOR AS door,
  v.FACTORYDATE AS factoryDate, v.ONLINEDATE AS onlineDate, v.SCRAPDATE AS scrapDate, v.REMARK AS remark,
  v.WRITER AS writer, v.WRITETIME AS writeTime, u.NAME AS writerName`;

/** 车辆表统一关联提交人；已审核列表再关联审核人。 */
const FROM_VEHICLE = 'FROM VEHICLE v LEFT JOIN USER u ON u.id = v.WRITER';

async function route(request, env) {
  const { method } = request;
  if (method !== 'GET' && method !== 'PATCH') {
    return jsonError('不支持此请求方法', 405, { Allow: 'GET, PATCH' });
  }

  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if ((origin !== null && origin !== url.origin) || (method === 'PATCH' && origin !== url.origin)
      || fetchSite === 'cross-site' || fetchSite === 'same-site') {
    return jsonError('仅允许同源请求', 403);
  }
  if (!env.mlttcd || !env.JWT_SECRET) return jsonError('车辆审核服务暂不可用', 503);

  const auth = await requireAdmin(request, env, ['admin', VEHICLE_REVIEW_ROLE]);
  if (!auth.ok) return auth.response;
  const { userId, exp } = auth.payload;
  const id = typeof userId === 'string' && /^\d+$/.test(userId) ? Number(userId) : userId;
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(exp) || exp <= Date.now() / 1000) {
    return jsonError('登录已过期，请重新登录', 401);
  }

  const db = env.mlttcd;
  const user = await db.prepare('SELECT adm FROM USER WHERE id = ?').bind(id).first();
  if (!user) return jsonError('账号不存在，请重新登录', 401);
  if (!canReviewVehicles(user.adm)) return jsonError('当前账号无车辆审核权限', 403);

  if (method === 'GET') {
    if (url.searchParams.get('scope') === 'reports') {
      await cleanupResolvedReports(db);
      const status = url.searchParams.get('status') ?? 'open';
      if (!['open', 'resolved', 'all'].includes(status)) return jsonError('反馈状态筛选不正确', 400);
      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit === null ? 20 : Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) return jsonError('反馈分页数量必须为 1–100', 400);

      const cursor = url.searchParams.get('after');
      let cursorTime = null;
      let cursorId = null;
      if (cursor !== null) {
        const splitAt = cursor.lastIndexOf('|');
        cursorTime = splitAt > 0 ? cursor.slice(0, splitAt) : '';
        cursorId = splitAt > 0 ? Number(cursor.slice(splitAt + 1)) : NaN;
        if (!cursorTime || !Number.isSafeInteger(cursorId) || cursorId <= 0 || cursorTime.length > 64) {
          return jsonError('反馈分页游标格式不正确', 400);
        }
      }

      const columns = `SELECT r.ID AS id, r.VEHICLE_ID AS vehicleId, r.USER_ID AS userId,
          r.CONTENT AS content, r.STATUS AS status, r.RESOLUTION AS resolution,
          r.WORKFLOW_STATUS AS workflowStatus, r.WRITETIME AS writeTime,
          r.RESOLVEDBY AS resolvedBy, r.RESOLVEDTIME AS resolvedTime, r.RESOLVENOTE AS resolveNote,
          v.COMPANY AS company, v.BRANCH AS branch, v.SELFNO AS selfNo, v.MODEL AS model,
          v.PLATE AS plate, v.PASS AS vehiclePass, reporter.NAME AS reporterName
        FROM VEHICLE_REPORT r LEFT JOIN VEHICLE v ON v.ID = r.VEHICLE_ID
        LEFT JOIN USER reporter ON reporter.id = r.USER_ID`;
      const statusClause = status === 'all' ? '' : ' WHERE r.STATUS = ?';
      const cursorClause = cursor === null
        ? ''
        : `${statusClause ? ' AND' : ' WHERE'} (r.WRITETIME < ? OR (r.WRITETIME = ? AND r.ID < ?))`;
      const bind = [];
      if (status !== 'all') bind.push(status);
      if (cursor !== null) bind.push(cursorTime, cursorTime, cursorId);
      bind.push(limit + 1);
      const { results } = await db.prepare(`${columns}${statusClause}${cursorClause}
        ORDER BY r.WRITETIME DESC, r.ID DESC LIMIT ?`).bind(...bind).all();
      const items = results.slice(0, limit);
      const last = items.at(-1);
      return json({ items, next: results.length > limit && last ? `${last.writeTime}|${last.id}` : null });
    }
    // 单条详情（审核页的已审核卡片进入详情页）：?id=<12 位车辆 ID>，不限制 PASS 状态。
    const detailId = url.searchParams.get('id');
    if (detailId !== null) {
      if (!ID_PATTERN.test(detailId)) return jsonError('车辆 ID 应为 12 位数字', 400);
      const row = await db.prepare(`SELECT ${COLUMNS}, v.PASS AS pass, v.PASSER AS passer, v.PASSTIME AS passTime,
            p.NAME AS passerName
          FROM VEHICLE v
          LEFT JOIN USER u ON u.id = v.WRITER
          LEFT JOIN USER p ON p.id = v.PASSER
          WHERE v.ID = ?`).bind(detailId).first();
      if (!row) return jsonError('车辆不存在', 404);
      return json({ success: true, data: row });
    }

    const after = url.searchParams.get('after');
    if (after !== null && !ID_PATTERN.test(after)) return jsonError('分页游标格式不正确', 400);
    const scope = url.searchParams.get('scope') ?? 'pending';
    if (scope !== 'pending' && scope !== 'reviewed') return jsonError('审核状态筛选不正确', 400);
    // reviewed 同时包含已通过（PASS=1）与已驳回（PASS=-1），避免驳回记录从后台消失。
    const { results } = await (scope === 'reviewed'
      ? db.prepare(`SELECT ${COLUMNS}, v.PASS AS pass, v.PASSER AS passer, v.PASSTIME AS passTime,
            p.NAME AS passerName
          FROM VEHICLE v
          LEFT JOIN USER u ON u.id = v.WRITER
          LEFT JOIN USER p ON p.id = v.PASSER
          WHERE v.PASS IN (1, -1) AND v.ID < ? ORDER BY v.ID DESC LIMIT ?`)
        .bind(after ?? '\uffff', PAGE_SIZE + 1)
      : db.prepare(`SELECT ${COLUMNS} ${FROM_VEHICLE} WHERE v.PASS = 0 AND v.ID > ? ORDER BY v.ID LIMIT ?`)
        .bind(after ?? '', PAGE_SIZE + 1)
    ).all();
    const items = results.slice(0, PAGE_SIZE);
    return json({ items, next: results.length > PAGE_SIZE ? items.at(-1).id : null });
  }

  const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return jsonError('仅接受 JSON 请求', 415);
  const body = await request.json().catch(() => null);
  if (body?.action === 'resolve-report') {
    if (!Number.isSafeInteger(body.reportId) || body.reportId <= 0
        || !['verified', 'not-actionable', 'needs-changes'].includes(body.decision)) {
      return jsonError('反馈处理参数无效', 400);
    }
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length > 500) return jsonError('处理说明不能超过 500 字', 400);
    const now = new Date().toISOString();
    const decisionLabel = body.decision === 'verified' ? '已核实，车辆已下架并通知作者修改'
      : body.decision === 'needs-changes' ? '修改仍需完善' : '未发现需要修改的问题';
    const resolutionNote = note ? `${decisionLabel}：${note}` : decisionLabel;
    if (body.decision !== 'not-actionable') {
      const report = await db.prepare('SELECT VEHICLE_ID, WORKFLOW_STATUS FROM VEHICLE_REPORT WHERE ID = ? AND STATUS = \'open\'')
        .bind(body.reportId).first();
      if (!report) return jsonError('反馈已处理或不存在', 409);
      if (report.WORKFLOW_STATUS === 'author-resubmitted' && body.decision === 'needs-changes') {
        const { meta } = await db.prepare(`UPDATE VEHICLE_REPORT
          SET WORKFLOW_STATUS = 'author-action', RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLVENOTE = ?
          WHERE ID = ? AND STATUS = 'open' AND WORKFLOW_STATUS = 'author-resubmitted'`)
          .bind(id, now, note || '修改仍需完善，请根据说明再次修改', body.reportId).run();
        return meta.changes === 1 ? json({ success: true, status: 'open', workflowStatus: 'author-action' })
          : jsonError('反馈状态已变化，请刷新后重试', 409);
      }
      if (report.WORKFLOW_STATUS === 'author-resubmitted' && body.decision === 'verified') {
        const [vehicleResult, reportResult] = await db.batch([
          db.prepare(`UPDATE VEHICLE SET PASS = 1, PASSER = ?, PASSTIME = ?
            WHERE ID = ? AND PASS = 0 AND EXISTS (SELECT 1 FROM VEHICLE_REPORT WHERE ID = ? AND STATUS = 'open' AND WORKFLOW_STATUS = 'author-resubmitted')`)
            .bind(id, now, report.VEHICLE_ID, body.reportId),
          db.prepare(`UPDATE VEHICLE_REPORT SET STATUS = 'resolved', WORKFLOW_STATUS = 'completed',
            RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLVENOTE = ?
            WHERE ID = ? AND STATUS = 'open' AND WORKFLOW_STATUS = 'author-resubmitted'
              AND EXISTS (SELECT 1 FROM VEHICLE WHERE ID = ? AND PASS = 1 AND PASSER = ? AND PASSTIME = ?)`)
            .bind(id, now, resolutionNote, body.reportId, report.VEHICLE_ID, id, now),
        ]);
        if (!vehicleResult?.meta?.changes || !reportResult?.meta?.changes) return jsonError('车辆状态或反馈已变化，请刷新后重试', 409);
        return json({ success: true, status: 'resolved', workflowStatus: 'completed' });
      }
      if (body.decision !== 'verified') {
        return jsonError('该审核结论不适用于当前状态', 400);
      }
      const [vehicleResult, reportResult] = await db.batch([
        db.prepare(`UPDATE VEHICLE SET PASS = 0, PASSER = NULL, PASSTIME = NULL
          WHERE ID = ? AND PASS = 1 AND EXISTS (SELECT 1 FROM VEHICLE_REPORT WHERE ID = ? AND STATUS = 'open' AND WORKFLOW_STATUS = 'pending-review')`)
          .bind(report.VEHICLE_ID, body.reportId),
        db.prepare(`UPDATE VEHICLE_REPORT SET RESOLUTION = 'verified', WORKFLOW_STATUS = 'author-action',
          RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLVENOTE = ?
          WHERE ID = ? AND STATUS = 'open' AND WORKFLOW_STATUS = 'pending-review'
            AND EXISTS (SELECT 1 FROM VEHICLE WHERE ID = ? AND PASS = 0 AND PASSER IS NULL AND PASSTIME IS NULL)`)
          .bind(id, now, resolutionNote, body.reportId, report.VEHICLE_ID),
      ]);
      if (!vehicleResult?.meta?.changes || !reportResult?.meta?.changes) return jsonError('车辆状态或反馈已变化，请刷新后重试', 409);
      return json({ success: true, status: 'open', workflowStatus: 'author-action' });
    }
    const { meta } = await db.prepare(`UPDATE VEHICLE_REPORT
      SET STATUS = 'resolved', RESOLUTION = 'not-actionable', WORKFLOW_STATUS = 'dismissed', RESOLVEDBY = ?, RESOLVEDTIME = ?, RESOLVENOTE = ?
      WHERE ID = ? AND STATUS = 'open' AND WORKFLOW_STATUS = 'pending-review'`)
      .bind(id, now, resolutionNote, body.reportId).run();
    return meta.changes === 1 ? json({ success: true, status: 'resolved' }) : jsonError('反馈已处理或不存在', 409);
  }
  if (typeof body?.id !== 'string' || !ID_PATTERN.test(body.id)
      || !['approve', 'reject'].includes(body.decision)) {
    return jsonError('请提供 12 位车辆 ID 和有效的审核操作', 400);
  }

  const pass = body.decision === 'approve' ? 1 : -1;
  const { meta } = await db.prepare(
    'UPDATE VEHICLE SET PASS = ?, PASSER = ?, PASSTIME = ? WHERE ID = ? AND PASS = 0',
  ).bind(pass, id, new Date().toISOString(), body.id).run();
  if (meta.changes !== 1) return jsonError('此记录已处理或已不存在', 409);
  if (pass === 1) {
    await db.prepare(`UPDATE VEHICLE_REPORT SET STATUS = 'resolved', WORKFLOW_STATUS = 'completed', RESOLVEDTIME = ?
      WHERE VEHICLE_ID = ? AND STATUS = 'open' AND WORKFLOW_STATUS = 'author-resubmitted'`)
      .bind(new Date().toISOString(), body.id).run();
  }
  return json({ success: true });
}

export async function onRequest({ request, env }) {
  let response;
  try {
    response = await route(request, env);
  } catch (error) {
    console.error('admin-vehicles request failed', error?.name, request.method);
    response = jsonError('车辆审核服务暂不可用，请稍后重试', 503);
  }
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  return response;
}
