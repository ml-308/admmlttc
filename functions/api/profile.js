/**
 * functions/api/profile.js
 * ─────────────────────────────────────────────────────────────
 * GET /api/profile
 *
 * 返回当前登录用户的公开档案（不含 password、TAK 等敏感列）。
 * · 身份：优先 `Authorization: Bearer`，其次 Cookie `admin_auth_token`
 * · 响应：统一附加 CORS 凭据头，允许 mlttc.bond 前端跨域携带 Cookie 调用
 */
import { requireAdmin } from '../_lib/auth-guard';
import { json, jsonError } from '../_lib/response';

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAdmin(request, env, ['admin', 'vehicle-review']);
    if (!auth.ok) return auth.response;

    const user = await env.mlttcd.prepare(
      'SELECT id, email, NAME, city, registertime, adm FROM USER WHERE id = ?'
    ).bind(auth.payload.userId).first();

    if (!user) {
      return jsonError('用户不存在', 404);
    }

    return json({ user }, 200);
  } catch (err) {
    console.error('读取管理员资料失败:', err);
    return jsonError('服务器错误', 500);
  }
}
