import { requireAdmin } from '../_lib/auth-guard.js';
import { json, jsonError } from '../_lib/response.js';
import { canReviewVehicles, VEHICLE_REVIEW_ROLE } from '../../lib/vehicle-review.mjs';

const PAGE_SIZE = 20;
const ID_PATTERN = /^\d{12}$/;
const COLUMNS = `ID AS id, SELFNO AS selfNo, COMPANY AS company, BRANCH AS branch, MODEL AS model,
  OPERATIONSTATUS AS operationStatus, FUELTYPE AS fuelType, VIN AS vin, FACTORYNO AS factoryNo,
  VEHICLETYPE AS vehicleType, PLATE AS plate, PLATEREGION AS plateRegion, PLATEPREFIX AS platePrefix,
  PLATESUFFIX AS plateSuffix, ENGINE AS engine, MOTOR AS motor, BATTERY AS battery,
  TRANSMISSION AS transmission, AXLE AS axle, CHASSIS AS chassis, TIRE AS tire,
  SUSPENSION AS suspension, STEP AS step, AIRCONDITIONER AS airConditioner, DOOR AS door,
  FACTORYDATE AS factoryDate, ONLINEDATE AS onlineDate, SCRAPDATE AS scrapDate, REMARK AS remark,
  WRITER AS writer, WRITETIME AS writeTime`;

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
    const after = url.searchParams.get('after');
    if (after !== null && !ID_PATTERN.test(after)) return jsonError('分页游标格式不正确', 400);
    const scope = url.searchParams.get('scope') ?? 'pending';
    if (scope !== 'pending' && scope !== 'reviewed') return jsonError('审核状态筛选不正确', 400);
    const { results } = await (scope === 'reviewed'
      ? db.prepare(`SELECT ${COLUMNS}, PASS AS pass, PASSER AS passer, PASSTIME AS passTime
          FROM VEHICLE WHERE PASS = 1 AND ID < ? ORDER BY ID DESC LIMIT ?`)
        .bind(after ?? '\uffff', PAGE_SIZE + 1)
      : db.prepare(`SELECT ${COLUMNS} FROM VEHICLE WHERE PASS = 0 AND ID > ? ORDER BY ID LIMIT ?`)
        .bind(after ?? '', PAGE_SIZE + 1)
    ).all();
    const items = results.slice(0, PAGE_SIZE);
    return json({ items, next: results.length > PAGE_SIZE ? items.at(-1).id : null });
  }

  const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return jsonError('仅接受 JSON 请求', 415);
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || !ID_PATTERN.test(body.id)
      || !['approve', 'reject'].includes(body.decision)) {
    return jsonError('请提供 12 位车辆 ID 和有效的审核操作', 400);
  }

  const pass = body.decision === 'approve' ? 1 : -1;
  const { meta } = await db.prepare(
    'UPDATE VEHICLE SET PASS = ?, PASSER = ?, PASSTIME = ? WHERE ID = ? AND PASS = 0',
  ).bind(pass, id, new Date().toISOString(), body.id).run();
  return meta.changes === 1 ? json({ success: true }) : jsonError('此记录已处理或已不存在', 409);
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
