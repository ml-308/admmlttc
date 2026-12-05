import { verifyToken } from '../auth.js';
import { jsonError } from './response.js';

/** 校验 Bearer JWT。默认仅接受原有后台管理员角色。 */
export async function requireAdmin(request, env, allowedRoles = ['admin']) {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, response: jsonError('未授权', 401) };
  }

  let payload;
  try {
    payload = await verifyToken(authHeader.substring(7), env.JWT_SECRET);
  } catch {
    return { ok: false, response: jsonError('登录已过期', 401) };
  }

  if (!allowedRoles.includes(payload?.role)) {
    return { ok: false, response: jsonError('无管理员权限', 403) };
  }

  return { ok: true, payload };
}
