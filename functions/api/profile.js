/**
 * functions/api/profile.js
 * ─────────────────────────────────────────────────────────────
 * GET  /api/profile  返回当前登录管理员的公开档案（不含 password、TAK）。
 * PUT  /api/profile  修改当前管理员的昵称 / 所在地（仅本人，字段可选）。
 *
 * 鉴权：Authorization: Bearer <管理员 JWT>（角色 admin 或 vehicle-review）
 * 写操作要求同源 + JSON 请求。
 */
import { requireAdmin } from '../_lib/auth-guard';
import { json, jsonError } from '../_lib/response';

const PROFILE_COLUMNS = 'id, email, NAME, city, registertime, adm';

async function readUser(env, userId) {
  return env.mlttcd.prepare(`SELECT ${PROFILE_COLUMNS} FROM USER WHERE id = ?`).bind(userId).first();
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAdmin(request, env, ['admin', 'vehicle-review']);
    if (!auth.ok) return auth.response;

    const user = await readUser(env, auth.payload.userId);
    if (!user) return jsonError('用户不存在', 404);

    return json({ user }, 200);
  } catch (err) {
    console.error('读取管理员资料失败:', err);
    return jsonError('服务器错误', 500);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const auth = await requireAdmin(request, env, ['admin', 'vehicle-review']);
    if (!auth.ok) return auth.response;

    const origin = request.headers.get('Origin');
    if (origin !== new URL(request.url).origin) {
      return jsonError('仅允许同源请求', 403);
    }
    const contentType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      return jsonError('仅接受 JSON 请求', 415);
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonError('无效的请求数据', 400);
    }

    const rawName = body.name !== undefined ? body.name : body.NAME;
    const hasName = rawName !== undefined && rawName !== null;
    const hasCity = body.city !== undefined && body.city !== null;
    if (!hasName && !hasCity) return jsonError('没有需要更新的内容', 400);

    let name = null;
    if (hasName) {
      if (typeof rawName !== 'string') return jsonError('昵称应为文本', 400);
      name = rawName.trim();
      if (!name) return jsonError('昵称不能为空', 400);
      if (name.includes('@')) return jsonError('昵称不能包含@字符', 400);
      if (name.length > 6) return jsonError('昵称不能超过6个字符', 400);
      const existing = await env.mlttcd.prepare(
        'SELECT id FROM USER WHERE NAME = ? AND id != ?'
      ).bind(name, auth.payload.userId).first();
      if (existing) return jsonError('该昵称已被使用', 409);
    }

    let city = null;
    if (hasCity) {
      if (typeof body.city !== 'string') return jsonError('所在地应为文本', 400);
      city = body.city.trim();
      if (city.length > 6) return jsonError('所在地不能超过6个字符', 400);
    }

    const result = await env.mlttcd.prepare(
      'UPDATE USER SET NAME = COALESCE(?, NAME), CITY = COALESCE(?, CITY) WHERE id = ?'
    ).bind(name, city, auth.payload.userId).run();
    if (!result?.meta || result.meta.changes === 0) {
      // 值没有变化时 D1 也可能返回 0 行变更，回查用户是否存在
      const exists = await env.mlttcd.prepare('SELECT id FROM USER WHERE id = ?').bind(auth.payload.userId).first();
      if (!exists) return jsonError('用户不存在', 404);
    }

    const user = await readUser(env, auth.payload.userId);
    return json({ success: true, user }, 200);
  } catch (err) {
    console.error('更新管理员资料失败:', err);
    return jsonError('服务器错误', 500);
  }
}
