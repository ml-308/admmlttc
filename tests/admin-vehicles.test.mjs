import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { onRequestPost as login } from '../functions/api/admin-login.js';
import { onRequest as vehicles } from '../functions/api/admin-vehicles.js';
import { requireAdmin } from '../functions/_lib/auth-guard.js';
import { cleanupResolvedReports } from '../functions/_lib/cleanup-resolved-reports.js';
import { hashPassword } from '../functions/_lib/password.js';
import { signToken, verifyToken } from '../functions/auth.js';
import { getRoleInfo } from '../src/utils/role.js';
import { ADMIN_LOGIN_PAGE } from '../src/core/auth.js';
import {
  VEHICLE_FIELD_GROUPS, VEHICLE_META_FIELDS, VEHICLE_REVIEW_FIELDS, storageDeviceItems,
} from '../src/utils/vehicle-display.js';

// Run with Node 22.13+ and the path to the shared 0001_vehicle.sql migration.
const migration = process.env.VEHICLE_MIGRATION;
assert.ok(migration, 'Set VEHICLE_MIGRATION to the original 0001_vehicle.sql path');
const sql = new DatabaseSync(':memory:');
after(() => sql.close());
sql.exec(readFileSync(migration, 'utf8'));
sql.exec('CREATE TABLE USER (id INTEGER PRIMARY KEY, email TEXT, NAME TEXT, password TEXT, adm TEXT, TAK TEXT)');
const password = await hashPassword('test password');
for (const [id, adm] of [[1, 'adm'], [2, ' AdM '], [3, 'STATION'], [4, 'user'], [5, 'admin'], [6, null]]) {
  sql.prepare('INSERT INTO USER VALUES (?, ?, ?, ?, ?, ?)').run(id, `${id}@test.invalid`, `user${id}`, password, adm, 'test TAK');
}
const vehicleId = integer => String(integer).padStart(12, '0');
const insert = sql.prepare(`INSERT INTO VEHICLE
  (ID, COMPANY, MODEL, FUELTYPE, VEHICLETYPE, PLATEREGION, PLATEPREFIX, PLATESUFFIX, VIN, REMARK, WRITER, WRITETIME, FINGERPRINT)
  VALUES (?, '测试车队', '车型', '电力', '公交车', 'mainland', '琼A', '12345', ?, ?, 4, '2026-01-01T00:00:00.000Z', ?)`);
for (let i = 1; i <= 25; i++) {
  insert.run(vehicleId(i), `TESTVEHICLE${String(i).padStart(6, '0')}`, '<b>备注</b>', vehicleId(i));
}
sql.exec(`CREATE TABLE VEHICLE_REPORT (
  ID INTEGER PRIMARY KEY AUTOINCREMENT, VEHICLE_ID TEXT NOT NULL, USER_ID INTEGER NOT NULL,
  CONTENT TEXT NOT NULL, STATUS TEXT NOT NULL, RESOLUTION TEXT, WORKFLOW_STATUS TEXT NOT NULL DEFAULT 'pending-review',
  WRITETIME TEXT NOT NULL, RESOLVEDBY INTEGER, RESOLVEDTIME TEXT, RESOLVENOTE TEXT
)`);
sql.prepare(`INSERT INTO VEHICLE_REPORT (ID, VEHICLE_ID, USER_ID, CONTENT, STATUS, WRITETIME, RESOLVEDBY, RESOLVEDTIME, RESOLVENOTE)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(1, vehicleId(1), 4, '<script>unsafe()</script>', 'open', '2026-01-03T00:00:00.000Z', null, null, null);
sql.prepare(`INSERT INTO VEHICLE_REPORT (ID, VEHICLE_ID, USER_ID, CONTENT, STATUS, RESOLUTION, WORKFLOW_STATUS, WRITETIME, RESOLVEDBY, RESOLVEDTIME, RESOLVENOTE)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(2, '999999999999', 4, '已处理反馈', 'resolved', 'not-actionable', 'dismissed', new Date().toISOString(), 1, new Date(Date.now() - 2 * 86400000).toISOString(), '已核实');
const timestamp = '2026-01-02T00:00:00.000Z';
sql.prepare('UPDATE VEHICLE SET PASS = 1, PASSER = 1, PASSTIME = ? WHERE ID = ?').run(timestamp, vehicleId(2));
sql.prepare('UPDATE VEHICLE SET PASS = -1, PASSER = 1, PASSTIME = ? WHERE ID = ?').run(timestamp, vehicleId(3));

let updateCalls = 0;
const env = {
  JWT_SECRET: 'test-only key',
  mlttcd: {
    prepare(query) {
      const statement = sql.prepare(query);
      return { bind: (...args) => ({
        first: async () => statement.get(...args),
        all: async () => ({ results: statement.all(...args) }),
        run: async () => {
          if (query.startsWith('UPDATE VEHICLE SET PASS = ?, PASSER = ?, PASSTIME = ?')) updateCalls++;
          return { meta: statement.run(...args) };
        },
      }) };
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  },
};
const origin = 'https://admin.test.invalid';
const apiPath = '/api/admin-vehicles';
const tokens = new Map();
function loginRequest(id, credentials = {}) {
  return login({ env, request: new Request(`${origin}/api/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${id}@test.invalid`, password: 'test password', adminToken: 'test TAK', ...credentials }),
  }) });
}
function makeRequest(token, { method = 'GET', query = '', headers = {}, body } = {}) {
  return new Request(`${origin}${apiPath}${query}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body,
  });
}
async function call(token, options) {
  const response = await vehicles({ request: makeRequest(token, options), env });
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  return response;
}
function decision(token, id, action, extra = {}) {
  const options = { method: 'PATCH', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, decision: action, passer: 999, userId: 999 }), ...extra };
  return call(token, options);
}

for (const id of [1, 2, 3]) {
  const response = await loginRequest(id);
  assert.equal(response.status, 200);
  const { token } = await response.json();
  assert.equal((await verifyToken(token, env.JWT_SECRET)).role, 'admin');
  tokens.set(id, token);
}

test('admin login and role labels use the stored roles, with password and TAK required', async () => {
  assert.equal((await loginRequest(2, { password: 'wrong' })).status, 401);
  assert.equal((await loginRequest(2, { adminToken: 'wrong' })).status, 401);
  for (const id of [4, 5, 6]) assert.equal((await loginRequest(id)).status, 401);
  assert.equal(ADMIN_LOGIN_PAGE, '/index.html');
  assert.equal((await requireAdmin(makeRequest(tokens.get(3)), env)).ok, true);
  for (const [role, label] of [['adm', '管理员'], [' AdM ', '管理员'], ['STATION', '站长'],
    ['user', '普通用户'], ['admin', '普通用户'], [null, '普通用户']]) {
    assert.equal(getRoleInfo(role).text, label);
  }
});

test('vehicle display groups cover all fields shown in review and detail views', () => {
  const grouped = VEHICLE_FIELD_GROUPS.flatMap(group => group.fields.map(([key]) => key));
  assert.deepEqual(storageDeviceItems('磷酸铁锂+刀片电池'), ['磷酸铁锂', '刀片电池']);
  assert.deepEqual(storageDeviceItems('老式电池型号'), ['老式电池型号']);
  assert.deepEqual(storageDeviceItems('A++ B+'), ['A', 'B']);
  assert.deepEqual(storageDeviceItems(null), []);
  assert.equal(VEHICLE_FIELD_GROUPS.flatMap(group => group.fields).find(([key]) => key === 'battery')[1], '储能设备');
  assert.equal(new Set(grouped).size, grouped.length);
  const meta = VEHICLE_META_FIELDS.map(([key]) => key);
  assert.deepEqual(meta, ['writerLabel', 'writeTime']);
  assert.deepEqual(VEHICLE_REVIEW_FIELDS.map(([key]) => key), ['statusText', 'passerLabel', 'passTime']);

  const displayed = [...grouped, ...meta];
  const expected = [
    'id', 'selfNo', 'company', 'branch', 'model', 'operationStatus', 'fuelType', 'vin', 'factoryNo',
    'vehicleType', 'plate', 'plateRegion', 'platePrefix', 'plateSuffix', 'engine', 'motor', 'battery',
    'transmission', 'axle', 'chassis', 'tire', 'suspension', 'step', 'airConditioner', 'door',
    'factoryDate', 'onlineDate', 'scrapDate', 'remark', 'writerLabel', 'writeTime',
  ];
  assert.deepEqual([...displayed].sort(), [...expected].sort());
});

test('queue pages are pending-only, ordered, complete, and scoped to live DB roles', async () => {
  const first = await call(tokens.get(1));
  assert.equal(first.status, 200);
  const { items, next } = await first.json();
  const expected = Array.from({ length: 25 }, (_, i) => vehicleId(i + 1)).filter(id => ![vehicleId(2), vehicleId(3)].includes(id));
  assert.deepEqual(items.map(item => item.id), expected.slice(0, 20));
  assert.equal(items[0].vin, 'TESTVEHICLE000001');
  assert.equal(items[0].plate, '琼A12345');
  assert.equal(items[0].writer, 4);
  assert.equal(items[0].writerName, 'user4');
  assert.equal(items[0].writeTime, '2026-01-01T00:00:00.000Z');
  assert.equal(items[0].remark, '<b>备注</b>');
  assert.equal(Object.keys(items[0]).length, 32);
  assert.equal(next, expected[19]);
  const second = await call(tokens.get(3), { query: `?after=${next}` });
  assert.equal(second.status, 200);
  const tail = await second.json();
  assert.deepEqual(tail.items.map(item => item.id), expected.slice(20));
  assert.equal(tail.next, null);
  assert.deepEqual(await (await call(tokens.get(1), { query: '?after=999999999999' })).json(), { items: [], next: null });
  assert.equal((await call(tokens.get(1), { query: '?after=123' })).status, 400);
  assert.equal((await call(tokens.get(1), { query: '?scope=unknown' })).status, 400);

  const reviewed = await call(tokens.get(3), { query: '?scope=reviewed' });
  assert.equal(reviewed.status, 200);
  const reviewedBody = await reviewed.json();
  assert.equal(reviewedBody.next, null);
  assert.deepEqual(
    reviewedBody.items.map(item => [item.id, item.pass, item.passer, item.passerName, item.writerName]),
    [[vehicleId(3), -1, 1, 'user1', 'user4'], [vehicleId(2), 1, 1, 'user1', 'user4']],
  );
});

test('resolved reports are deleted only after three days', async () => {
  const now = Date.now();
  const cutoff = new Date(now - 3 * 86400000).toISOString();
  const oldTime = new Date(now - 4 * 86400000).toISOString();
  const recentTime = new Date(now - 2 * 86400000).toISOString();
  sql.prepare(`INSERT INTO VEHICLE_REPORT (VEHICLE_ID, USER_ID, CONTENT, STATUS, WRITETIME, RESOLVEDTIME)
    VALUES (?, ?, ?, 'resolved', ?, ?)`).run(vehicleId(4), 4, 'expired', oldTime, oldTime);
  sql.prepare("UPDATE VEHICLE_REPORT SET WORKFLOW_STATUS = 'completed' WHERE CONTENT = 'expired'").run();
  sql.prepare(`INSERT INTO VEHICLE_REPORT (VEHICLE_ID, USER_ID, CONTENT, STATUS, WRITETIME, RESOLVEDTIME)
    VALUES (?, ?, ?, 'resolved', ?, ?)`).run(vehicleId(5), 4, 'recent', recentTime, recentTime);
  sql.prepare("UPDATE VEHICLE_REPORT SET WORKFLOW_STATUS = 'completed' WHERE CONTENT = 'recent'").run();
  sql.prepare(`INSERT INTO VEHICLE_REPORT (VEHICLE_ID, USER_ID, CONTENT, STATUS, WRITETIME)
    VALUES (?, ?, ?, 'open', ?)`).run(vehicleId(6), 4, 'open', oldTime);

  const removed = await cleanupResolvedReports(env.mlttcd, now);
  assert.equal(removed.VEHICLE_REPORT, 1);
  assert.equal(sql.prepare('SELECT COUNT(*) AS count FROM VEHICLE_REPORT WHERE CONTENT = ?').get('expired').count, 0);
  assert.equal(sql.prepare('SELECT COUNT(*) AS count FROM VEHICLE_REPORT WHERE CONTENT = ?').get('recent').count, 1);
  assert.equal(sql.prepare('SELECT COUNT(*) AS count FROM VEHICLE_REPORT WHERE CONTENT = ?').get('open').count, 1);
  assert.equal(Date.parse(cutoff), now - 3 * 86400000);
  sql.prepare('DELETE FROM VEHICLE_REPORT WHERE CONTENT IN (?, ?, ?)').run('expired', 'recent', 'open');
});

test('vehicle report review resolves only the selected report with server-side reviewer metadata', async () => {
  const token = tokens.get(1);
  const inserted = sql.prepare(`INSERT INTO VEHICLE_REPORT (VEHICLE_ID, USER_ID, CONTENT, STATUS, WRITETIME)
    VALUES (?, ?, ?, 'open', ?)`).run(vehicleId(2), 4, '审核目标反馈', new Date().toISOString());
  const reportId = Number(inserted.lastInsertRowid);
  const before = sql.prepare('SELECT PASS FROM VEHICLE WHERE ID = ?').get(vehicleId(2)).PASS;
  const response = await call(token, { method: 'PATCH', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'resolve-report', reportId, decision: 'verified', note: '已核实，已转交维护' }) });
  assert.equal(response.status, 200);
  const report = sql.prepare('SELECT STATUS, RESOLUTION, WORKFLOW_STATUS, RESOLVEDBY, RESOLVEDTIME, RESOLVENOTE FROM VEHICLE_REPORT WHERE ID = ?').get(reportId);
  assert.equal(report.STATUS, 'open');
  assert.equal(report.RESOLUTION, 'verified');
  assert.equal(report.WORKFLOW_STATUS, 'author-action');
  assert.equal(report.RESOLVEDBY, 1);
  assert.ok(Number.isFinite(Date.parse(report.RESOLVEDTIME)));
  assert.equal(report.RESOLVENOTE, '已核实，车辆已下架并通知作者修改：已核实，已转交维护');
  updateCalls = 0;
  assert.equal(sql.prepare('SELECT PASS FROM VEHICLE WHERE ID = ?').get(vehicleId(2)).PASS, 0);
  assert.equal((await call(token, { method: 'PATCH', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'resolve-report', reportId, decision: 'not-actionable' }) })).status, 409);
  assert.equal((await call(token, { method: 'PATCH', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'resolve-report', reportId: 2, decision: 'verified', note: 'x'.repeat(501) }) })).status, 400);

  sql.prepare("UPDATE VEHICLE_REPORT SET WORKFLOW_STATUS = 'author-resubmitted' WHERE ID = ?").run(reportId);
  const approved = await call(token, { method: 'PATCH', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'resolve-report', reportId, decision: 'verified', note: '已复核通过' }) });
  assert.equal(approved.status, 200);
  assert.equal(sql.prepare('SELECT PASS FROM VEHICLE WHERE ID = ?').get(vehicleId(2)).PASS, 1);
  const completed = sql.prepare('SELECT STATUS, WORKFLOW_STATUS FROM VEHICLE_REPORT WHERE ID = ?').get(reportId);
  assert.equal(completed.STATUS, 'resolved');
  assert.equal(completed.WORKFLOW_STATUS, 'completed');
});

test('vehicle reports are admin-only, filtered, stable-cursor paginated, and retain deleted vehicles', async () => {
  const open = await call(tokens.get(1), { query: '?scope=reports&status=open' });
  assert.equal(open.status, 200);
  const openBody = await open.json();
  assert.equal(open.headers.get('Cache-Control'), 'no-store');
  assert.equal(openBody.items.length, 1);
  const firstReport = openBody.items.find(item => item.content === '<script>unsafe()</script>');
  assert.ok(firstReport);
  assert.equal(firstReport.id, 1);
  assert.equal(firstReport.company, '测试车队');
  assert.equal(openBody.next, null);

  const resolved = await call(tokens.get(3), { query: '?scope=reports&status=resolved' });
  const resolvedBody = await resolved.json();
  const orphanReport = resolvedBody.items.find(item => item.vehicleId === '999999999999');
  assert.ok(orphanReport);
  assert.equal(orphanReport.company, null);
  assert.equal(orphanReport.resolveNote, '已核实');
  assert.equal((await call(tokens.get(1), { query: '?scope=reports&status=unknown' })).status, 400);
  assert.equal((await call(tokens.get(1), { query: '?scope=reports&limit=101' })).status, 400);
  assert.equal((await call(tokens.get(1), { query: '?scope=reports&after=invalid' })).status, 400);
  assert.equal((await call(null, { query: '?scope=reports' })).status, 401);
});

test('vehicle detail endpoint returns any status with submitter and reviewer names', async () => {
  const pending = await call(tokens.get(1), { query: `?id=${vehicleId(1)}` });
  assert.equal(pending.status, 200);
  const pendingBody = await pending.json();
  assert.equal(pendingBody.success, true);
  assert.equal(pendingBody.data.id, vehicleId(1));
  assert.equal(pendingBody.data.pass, 0);
  assert.equal(pendingBody.data.writer, 4);
  assert.equal(pendingBody.data.writerName, 'user4');
  assert.equal(pendingBody.data.passer, null);
  assert.equal(pendingBody.data.passerName, null);
  assert.equal(Object.keys(pendingBody.data).length, 36);

  const rejected = await call(tokens.get(3), { query: `?id=${vehicleId(3)}` });
  assert.equal(rejected.status, 200);
  const rejectedBody = await rejected.json();
  assert.equal(rejectedBody.data.pass, -1);
  assert.equal(rejectedBody.data.passer, 1);
  assert.equal(rejectedBody.data.passerName, 'user1');

  assert.equal((await call(tokens.get(1), { query: '?id=123' })).status, 400);
  assert.equal((await call(tokens.get(1), { query: '?id=000000000000' })).status, 404);
  assert.equal((await call(null, { query: `?id=${vehicleId(1)}` })).status, 401);
});

test('both methods deny unauthorized, missing users, and accounts whose role changed', async () => {
  const expired = await signToken({ role: 'admin', userId: 1 }, env.JWT_SECRET, -10);
  const noExpiry = await signToken({ role: 'admin', userId: 1 }, env.JWT_SECRET, null);
  const wrongSecret = await signToken({ role: 'admin', userId: 1 }, 'wrong secret');
  const wrongRole = await signToken({ role: 'user', userId: 1 }, env.JWT_SECRET);
  const missingUser = await signToken({ role: 'admin', userId: 999 }, env.JWT_SECRET);
  const ordinaryUser = await signToken({ role: 'admin', userId: 4, email: '4@test.invalid' }, env.JWT_SECRET);
  const legacyRole = await signToken({ role: 'vehicle-review', userId: 5, email: '5@test.invalid' }, env.JWT_SECRET);
  const invalidId = await signToken({ role: 'admin', userId: true }, env.JWT_SECRET);
  const checks = [[null, 401], [expired, 401], [noExpiry, 401], [wrongSecret, 401], [wrongRole, 403],
    [invalidId, 401], [missingUser, 401], [ordinaryUser, 401], [legacyRole, 403]];
  for (const [token, code] of checks) {
    assert.equal((await call(token)).status, code);
    assert.equal((await decision(token, vehicleId(1), 'approve')).status, code);
  }
  sql.prepare('UPDATE USER SET adm = ? WHERE id = ?').run('user', 2);
  try {
    assert.equal((await call(tokens.get(2))).status, 401);
    assert.equal((await decision(tokens.get(2), vehicleId(1), 'approve')).status, 401);
  } finally {
    sql.prepare('UPDATE USER SET adm = ? WHERE id = ?').run(' AdM ', 2);
  }
  assert.equal(updateCalls, 0);
});

test('wrong origin, content type, method or decision cannot write', async () => {
  const token = tokens.get(1);
  for (const headers of [{}, { Origin: 'https://public.test.invalid' }, { Origin: origin, 'Sec-Fetch-Site': 'same-site' }]) {
    assert.equal((await decision(token, vehicleId(1), 'approve', { headers })).status, 403);
  }
  assert.equal((await call(token, { headers: { Origin: 'https://public.test.invalid' } })).status, 403);
  assert.equal((await call(token, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await decision(token, vehicleId(1), 'approve', { headers: { Origin: origin } })).status, 415);
  assert.equal((await decision(token, vehicleId(1), 'approve', { body: '{' })).status, 400);
  assert.equal((await decision(token, vehicleId(1), 'delete')).status, 400);
  assert.equal((await decision(token, 1, 'approve')).status, 400);
  const post = await call(token, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('Allow'), 'GET, PATCH');
  assert.equal(updateCalls, 0);
});

test('approve and reject bind reviewer ID and ISO time, with one write per review and stale conflicts', async () => {
  const reviewer = tokens.get(1);
  const station = tokens.get(3);
  const state = sql.prepare('SELECT PASS, PASSER, PASSTIME FROM VEHICLE WHERE ID = ?');
  const responses = await Promise.all([decision(reviewer, vehicleId(1), 'approve'), decision(station, vehicleId(1), 'reject')]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  const winner = responses[0].ok ? { reviewer: 1, pass: 1 } : { reviewer: 3, pass: -1 };
  const first = state.get(vehicleId(1));
  assert.equal(first.PASS, winner.pass);
  assert.equal(first.PASSER, winner.reviewer);
  assert.equal(new Date(first.PASSTIME).toISOString(), first.PASSTIME);
  assert.equal((await decision(reviewer, vehicleId(1), 'approve')).status, 409);
  assert.deepEqual(state.get(vehicleId(1)), first);
  assert.equal((await decision(station, vehicleId(4), 'reject')).status, 200);
  assert.equal(state.get(vehicleId(4)).PASS, -1);
  assert.equal(state.get(vehicleId(4)).PASSER, 3);
  assert.equal((await decision(station, vehicleId(5), 'approve')).status, 200);
  assert.equal(state.get(vehicleId(5)).PASS, 1);
  assert.equal(state.get(vehicleId(5)).PASSER, 3);
  assert.equal((await decision(reviewer, '999999999999', 'approve')).status, 409);
  assert.equal(updateCalls, 6);
  const reviewed = await call(station, { query: '?scope=reviewed' });
  assert.equal(reviewed.status, 200);
  const reviewedItems = (await reviewed.json()).items;
  assert.ok(reviewedItems.some(item =>
    item.id === vehicleId(5) && item.pass === 1 && item.passer === 3 && item.passerName === 'user3'));
  assert.ok(reviewedItems.some(item =>
    item.id === vehicleId(4) && item.pass === -1 && item.passer === 3 && item.passerName === 'user3'));
  assert.ok(reviewedItems.some(item =>
    item.id === vehicleId(3) && item.pass === -1 && item.passer === 1 && item.passerName === 'user1'));
  assert.ok(reviewedItems.every(item => item.pass === 1 || item.pass === -1));
});

test('both administrator and station accounts can review vehicles', async () => {
  const admin = tokens.get(1);
  const station = tokens.get(3);
  for (const token of [admin, station]) {
    assert.equal((await call(token)).status, 200);
    assert.equal((await call(token, { query: '?scope=reviewed' })).status, 200);
  }

  assert.equal((await decision(admin, vehicleId(6), 'approve')).status, 200);
  assert.equal((await decision(station, vehicleId(7), 'reject')).status, 200);

  const state = sql.prepare('SELECT PASS, PASSER, PASSTIME FROM VEHICLE WHERE ID = ?');
  const approved = state.get(vehicleId(6));
  assert.equal(approved.PASS, 1);
  assert.equal(approved.PASSER, 1);
  assert.ok(approved.PASSTIME);
  const rejected = state.get(vehicleId(7));
  assert.equal(rejected.PASS, -1);
  assert.equal(rejected.PASSER, 3);
  assert.ok(rejected.PASSTIME);

  const reviewed = await (await call(admin, { query: '?scope=reviewed' })).json();
  assert.ok(reviewed.items.some(item =>
    item.id === vehicleId(6) && item.pass === 1 && item.passer === 1 && item.passerName === 'user1'));
  assert.ok(reviewed.items.some(item =>
    item.id === vehicleId(7) && item.pass === -1 && item.passer === 3 && item.passerName === 'user3'));
});
