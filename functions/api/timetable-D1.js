/**
 * functions/api/timetable-D1.js
 * ─────────────────────────────────────────────────────────────
 * 时刻表主接口（D1 版）。
 *
 * GET    /api/timetable-D1?id=...   —— 查询单条时刻表详情（含作者昵称）
 * POST   /api/timetable-D1          —— 更新时刻表（必须带 id，仅作者本人可改）
 *
 * 说明：本文件同时包含 GET 用的 KV 频率限制与查询参数校验工具。
 */
import { json, jsonError } from '../_lib/response';
import { requireAdmin } from '../_lib/auth-guard';

export async function onRequestPost({ request, env }) {
    const auth = await requireAdmin(request, env);
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => null);
    if (!body) {
        return jsonError('无效的请求数据', 400);
    }

    const { id, city, way, start, end, special, time1, time2, etime } = body;
    const writetime = new Date().toISOString();

    // 管理员站点只负责「更新」已有时刻表，必须携带 ID
    if (!id) {
        return jsonError('缺少时刻表ID', 400);
    }

    // ─── 更新模式 ──────────────────────────
    if (id) {
        const owner = await env.mlttcd.prepare('SELECT WRITER FROM TIMETABLE WHERE ID = ?').bind(id).first();
        if (!owner) return jsonError('记录不存在', 404);
        const writer = owner.WRITER;

        // 动态构建 UPDATE SET 子句
        const sets = [];
        const params = [];

        if (city !== undefined && city !== null && typeof city === 'string' && city.trim().length > 0) {
            sets.push('CITY = ?');
            params.push(city.trim());
        }
        if (way !== undefined && way !== null && typeof way === 'string' && way.trim().length > 0) {
            sets.push('WAY = ?');
            params.push(way.trim());
        }
        if (start !== undefined && start !== null && typeof start === 'string' && start.trim().length > 0) {
            sets.push('START = ?');
            params.push(start.trim());
        }
        if (end !== undefined && end !== null && typeof end === 'string' && end.trim().length > 0) {
            sets.push('END = ?');
            params.push(end.trim());
        }
        if (special !== undefined && special !== null && typeof special === 'string') {
            sets.push('SPECIAL = ?');
            params.push(special.trim().length > 0 ? special.trim() : '无');
        }
        if (time1 !== undefined && time1 !== null && typeof time1 === 'string' && time1.trim().length > 0) {
            sets.push('TIMEONE = ?');
            params.push(time1.trim());
        }
        if (time2 !== undefined && time2 !== null && typeof time2 === 'string' && time2.trim().length > 0) {
            sets.push('TIMETWO = ?');
            params.push(time2.trim());
        }
        if (etime !== undefined && etime !== null && typeof etime === 'string' && etime.trim().length > 0) {
            sets.push('STARTTIME = ?');
            params.push(etime.trim());
        }
        sets.push('PASS = 0', 'BACK = 0', 'PASSER = ?');
        params.push(auth.payload.email || '管理员');

        if (sets.length === 0) {
            return jsonError('没有提供需要更新的字段', 400);
        }

        // 始终更新写入时间
        sets.push('WRITETIME = ?');
        params.push(writetime.trim());
        params.push(id);
        params.push(writer.trim());

        try {
            // 使用条件 UPDATE + 作者验证，一次查询代替 SELECT + UPDATE 两次
            const result = await env.mlttcd.prepare(
                `UPDATE TIMETABLE SET ${sets.join(', ')} WHERE ID = ? AND WRITER = ?`
            ).bind(...params).run();

            // D1 的 result.meta.changes > 0 表示有行被更新
            if (!result.meta || result.meta.changes === 0) {
                // 检查记录是否存在（区分"不存在"和"无权限"）
                const existing = await env.mlttcd.prepare(
                    'SELECT ID FROM TIMETABLE WHERE ID = ?'
                ).bind(id).first();

                if (!existing) {
                    return jsonError('记录不存在', 404);
                }
                return jsonError('无权修改此记录', 403);
            }

            return json({ success: true, id, message: '更新成功' }, 200);
        } catch (err) {
            console.error('更新错误:', err);
            return jsonError('数据库更新失败', 500);
        }
    }

}

// ─── 频率限制辅助 ─────────────────────────────────────────────
// 已移除：详情查询的「1 分钟 30 次」KV 限流不再需要。
// 原因见 onRequestGet 里的说明（纯读、KV 写额度只有 1000/天）；
// 连行不再有调用方，本地辅助函数与 `_lib/rate-limit` 的 import 一并删除。

// ─── 参数校验辅助 ─────────────────────────────────────────────
function validateSearchParam(value, maxLen) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return null;
  return trimmed;
}

//Get
export async function onRequestGet({request,env}){
    const auth = await requireAdmin(request, env);
    if (!auth.ok) return auth.response;

    try {
        // 不再做 KV 限流：本接口是纯读（管理端查看详情），而 KV 免费额度「写」只有 1000/天，
        // 每次详情查看消耗一次读+写会先把这个额度烧完；读请求的滥用交给 Cloudflare 面板的 WAF。
        // 写路径（onRequestPost）的管理员鉴权仍然保留，不受影响。

        const url = new URL(request.url);
        const id = url.searchParams.get("id");

        if (id && id !== '0') {
            // ID 查询（精确匹配，受控参数）
            const cleanId = validateSearchParam(id, 20);
            if (!cleanId) {
                return json({ success: false, message: 'ID 格式无效' }, 400);
            }

            console.log("按 ID 查询");
            try {
                const row = await env.mlttcd.prepare(
                    `SELECT t.ID, t.CITY, t.WAY, t.START, t."END", t.SPECIAL, t.TIMEONE, t.TIMETWO, t.STARTTIME,
                            t.WRITER, t.WRITETIME, t.PASSER, t.PASS, t.BACK, u.NAME as WRITER_NAME
                     FROM TIMETABLE t
                     LEFT JOIN USER u ON u.EMAIL = t.WRITER
                     WHERE t.ID = ?`
                ).bind(cleanId).first();

                if (!row) {
                    return json({ success: false, message: '未找到该记录' }, 404);
                }

                return json({ success: true, data: row }, 200);
            } catch (err) {
                console.error('ID 查询错误:', err);
                return jsonError('服务器内部错误', 500);
            }
        }

        return json({ success: false, message: '缺少 id 参数' }, 400);
    } catch (err) {
        console.error('管理员时刻表查询失败:', err);
        return jsonError('服务器内部错误', 500);
    }
}

// ─── 删除能力已移除 ──────────────────────────────────────────
// 时刻表数据不允许删除：原先的 onRequestDelete（DELETE /api/timetable-D1）已删除。
// Pages Functions 对未导出的方法会返回 405，因此删除请求现在会直接失败。
