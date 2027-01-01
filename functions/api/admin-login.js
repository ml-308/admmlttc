/**
 * functions/api/admin-login.js
 * ─────────────────────────────────────────────────────────────
 * POST /api/admin-login
 *
 * 管理后台登录，三步校验全部在服务端完成：
 *   1. 账号（邮箱或昵称）+ 密码正确
 *   2. `USER.adm` 为 `adm` 或 `STATION`（忽略大小写）
 *   3. 提交的 `adminToken` 与 `USER.TAK` 列一致
 */
import { signToken } from '../auth.js';
import { verifyPassword } from '../_lib/password.js';
import { json, jsonFail } from '../_lib/response.js';
import { normalizeDatabaseRole } from '../../lib/vehicle-review.mjs';

const ADMIN_ROLES = ['adm', 'station'];

/** 管理员 JWT 有效期（秒）：3 天 */
const ADMIN_TOKEN_EXPIRY = 259200;

export async function onRequestPost({ request, env }) {
  let stage = 'request';
  try {
    // Fail clearly when the Pages test environment is missing required bindings.
    // Otherwise the D1 access/signing operation below is caught as a misleading 500.
    if (!env?.mlttcd || typeof env.mlttcd.prepare !== 'function' ||
        typeof env.JWT_SECRET !== 'string' || !env.JWT_SECRET.trim()) {
      console.error('管理员登录配置错误：缺少 mlttcd D1 绑定或 JWT_SECRET');
      return jsonFail('登录服务配置错误，请检查测试环境绑定', 503);
    }

    // ── 解析并校验请求体 ──────────────────────────────────
    stage = 'parse-request';
    const body = await request.json().catch(() => null);
    if (!body) {
      return jsonFail('无效的请求数据', 400);
    }

    const { email, password, adminToken } = body;
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return jsonFail('账号和密码不能为空', 400);
    }
    if (!adminToken || !String(adminToken).trim()) {
      return jsonFail('请输入管理员令牌', 400);
    }

    // ── 查用户：含 @ 按邮箱匹配，否则按昵称匹配 ────────────
    const input = email.trim();
    const sql = input.includes('@')
      ? 'SELECT id, email, NAME, password, adm, TAK FROM USER WHERE email = ?'
      : 'SELECT id, email, NAME, password, adm, TAK FROM USER WHERE NAME = ?';
    stage = 'database-query';
    const user = await env.mlttcd.prepare(sql)
      .bind(input.includes('@') ? input.toLowerCase() : input)
      .first();

    if (!user) {
      return jsonFail('管理员账号或密码错误', 401);
    }

    // ── 校验密码 ──────────────────────────────────────────
    stage = 'password-verification';
    const isPasswordValid = await verifyPassword(password, user.password);
    if (!isPasswordValid) {
      return jsonFail('管理员账号或密码错误', 401);
    }

    // ── 校验管理员角色 ────────────────────────────────────
    const admValue = normalizeDatabaseRole(user.adm);
    if (!ADMIN_ROLES.includes(admValue)) {
      return jsonFail('管理员账号或密码错误', 401);
    }

    // ── 校验管理员令牌（宽松比较以兼容类型差异）───────────
    if (!user.TAK || user.TAK != String(adminToken).trim()) {
      return jsonFail('管理员账号或密码错误', 401);
    }

    // ── 签发 JWT ──────────────────────────────────────────
    stage = 'jwt-signing';
    const token = await signToken(
      { userId: user.id, email: user.email, role: 'admin' },
      env.JWT_SECRET,
      ADMIN_TOKEN_EXPIRY
    );

    return json({
      success: true,
      token,
      email: user.email,
      name: user.NAME,
      message: '管理员登录成功'
    }, 200);
  } catch (error) {
    // Log the failing operation without recording credentials or user data.
    console.error(`管理员登录错误（阶段：${stage}）:`, error);
    return jsonFail('服务器错误', 500);
  }
}
