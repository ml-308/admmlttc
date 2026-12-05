import { clearAdminSession, getAdminEmail, getAdminToken, requireAdminSession } from '../core/auth.js';
import { VEHICLE_REVIEW_ROLE } from '../../lib/vehicle-review.mjs';

const endpoint = '/api/admin-vehicles';
const primaryFields = [
  ['id', '车辆 ID'], ['selfNo', '自编号'], ['company', '公司'], ['branch', '分公司 / 车队'],
  ['model', '车型'], ['vehicleType', '车辆类型'], ['operationStatus', '运营状态'], ['fuelType', '燃料类型'],
  ['plate', '车牌号'], ['plateRegion', '车牌地区'], ['vin', 'VIN 码'], ['factoryNo', '出厂编号'],
];
const detailFields = [
  ['platePrefix', '车牌前缀'], ['plateSuffix', '车牌后缀'], ['engine', '发动机'], ['motor', '电机'],
  ['battery', '电池'], ['transmission', '变速器'], ['axle', '车桥'], ['chassis', '底盘'],
  ['tire', '轮胎'], ['suspension', '悬挂'], ['step', '踏步'], ['airConditioner', '空调'],
  ['door', '车门'], ['factoryDate', '出厂日期'], ['onlineDate', '上线日期'], ['scrapDate', '报废日期'],
  ['writer', '提交人 ID'], ['writeTime', '提交时间'], ['remark', '备注', true],
];
const plateRegions = new Map([['mainland', '中国大陆'], ['hk', '中国香港']]);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function fields(item, definitions) {
  const list = element('dl', null, 'detail-info-grid');
  for (const [key, label, wide] of definitions) {
    const raw = item[key];
    const value = key === 'plateRegion' ? (plateRegions.get(raw) ?? raw) : raw;
    const field = element('div', null, `detail-info-item${wide ? ' full-width' : ''}`);
    field.append(
      element('dt', label, 'detail-label'),
      element('dd', value ?? '—', 'detail-value'),
    );
    list.append(field);
  }
  return list;
}

const session = requireAdminSession('/index.html', ['admin', VEHICLE_REVIEW_ROLE]);
if (session) setup(session);

function setup(session) {
  const byId = id => document.getElementById(id);
  const list = byId('vehicleList');
  const status = byId('queueStatus');
  const feedback = byId('reviewFeedback');
  const heading = byId('queueTitle');
  const reload = byId('reloadBtn');
  const more = byId('moreBtn');
  const login = byId('loginLink');
  let cursor = null;
  let busy = false;
  let locked = false;

  byId('adminEmailDisplay').textContent = session.email || getAdminEmail();
  byId('logoutBtn').addEventListener('click', () => {
    clearAdminSession();
    window.location.href = '/index.html';
  });
  login.addEventListener('click', clearAdminSession);

  function updateControls() {
    reload.disabled = busy || locked;
    more.disabled = busy || locked;
    more.hidden = locked || !cursor;
    list.querySelectorAll('button').forEach(button => { button.disabled = busy || locked; });
  }

  async function request(path, options = {}) {
    const token = getAdminToken();
    if (!token) return { status: 401 };
    return fetch(path, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
    });
  }

  function showAuthorizationError(response) {
    if (response.status !== 401 && response.status !== 403) return false;
    locked = true;
    cursor = null;
    list.replaceChildren();
    feedback.textContent = '';
    status.textContent = response.status === 401 ? '登录已失效，请重新登录。' : '当前账号无车辆审核权限。';
    login.classList.toggle('hidden', response.status !== 401);
    heading.focus();
    return true;
  }

  function showCount() {
    const count = list.childElementCount;
    status.textContent = count ? `已加载 ${count} 条待审核车辆。` :
      (cursor ? '本页车辆已处理，可加载下一页。' : '暂无待审核车辆。');
  }

  async function decide(item, decision, card, button) {
    if (busy || locked) return;
    const verb = decision === 'approve' ? '通过' : '驳回';
    if (!window.confirm(`确认${verb}车辆 ${item.id}？`)) return;
    busy = true;
    updateControls();
    feedback.textContent = `正在${verb}车辆 ${item.id}…`;
    let focusTarget = button;
    try {
      const response = await request(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, decision }),
      });
      if (showAuthorizationError(response)) return;
      if (response.ok || response.status === 409) {
        focusTarget = card.nextElementSibling?.querySelector('h2') || (cursor ? more : heading);
        card.remove();
        feedback.textContent = response.ok ? `已${verb}车辆 ${item.id}。` : `车辆 ${item.id} 已处理或已不存在，已移出列表。`;
        showCount();
      } else {
        feedback.textContent = `未能${verb}车辆 ${item.id}，请重试。`;
      }
    } catch {
      feedback.textContent = '网络连接失败，请检查网络后重试。';
    } finally {
      busy = false;
      updateControls();
      if (!locked) focusTarget.focus();
    }
  }

  function cardFor(item) {
    const card = element('hcw-card');
    const title = element('h2', [item.company, item.model].filter(Boolean).join(' · ') || '车辆资料');
    title.tabIndex = -1;
    const header = element('div', null, 'card-title-row vehicle-card-heading');
    header.append(title);
    const details = element('details');
    details.append(element('summary', '更多车辆资料与提交信息'), fields(item, detailFields));
    const actions = element('div', null, 'review-actions');
    for (const [decision, label] of [['approve', '通过'], ['reject', '驳回']]) {
      const button = element('button', label, `vehicle-button vehicle-button--${decision}`);
      button.type = 'button';
      button.setAttribute('aria-label', `${label}车辆 ${item.id}`);
      button.addEventListener('click', () => decide(item, decision, card, button));
      actions.append(button);
    }
    card.append(header, fields(item, primaryFields), details, actions);
    return card;
  }

  async function load(append = false) {
    if (busy || locked || (append && !cursor)) return;
    busy = true;
    updateControls();
    list.setAttribute('aria-busy', 'true');
    feedback.textContent = '';
    status.textContent = append ? '正在加载下一页…' : '正在加载待审核车辆…';
    let focusTarget = append ? more : null;
    try {
      const path = append ? `${endpoint}?after=${encodeURIComponent(cursor)}` : endpoint;
      const response = await request(path);
      if (showAuthorizationError(response)) return;
      if (!response.ok) throw new Error('Queue request failed');
      const { items, next } = await response.json();
      if (!Array.isArray(items) || (next !== null && !/^\d{12}$/.test(next))) throw new Error('Invalid queue');
      const cards = items.map(cardFor);
      if (!append) list.replaceChildren();
      list.append(...cards);
      cursor = next;
      if (append) focusTarget = cards[0]?.querySelector('h2') || heading;
      showCount();
    } catch {
      status.textContent = append ? '下一页加载失败，请点击「加载更多」重试。' : '车辆列表加载失败，请点击「刷新列表」重试。';
    } finally {
      busy = false;
      list.setAttribute('aria-busy', 'false');
      updateControls();
      if (!locked) focusTarget?.focus();
    }
  }

  reload.addEventListener('click', () => load());
  more.addEventListener('click', () => load(true));
  load();
}
