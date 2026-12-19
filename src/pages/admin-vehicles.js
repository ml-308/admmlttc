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
  ['writerLabel', '提交人'], ['writeTime', '提交时间'], ['remark', '备注', true],
];
const plateRegions = new Map([['mainland', '中国大陆'], ['hk', '中国香港']]);
const idPattern = /^\d{12}$/;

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
    field.append(element('dt', label, 'detail-label'), element('dd', value ?? '—', 'detail-value'));
    list.append(field);
  }
  return list;
}

function titleFor(item) {
  return [item.company, item.model].filter(Boolean).join(' · ') || '车辆资料';
}

function personLabel(name, id) {
  const text = typeof name === 'string' ? name.trim() : '';
  if (text && id != null) return `${text}（ID ${id}）`;
  if (text) return text;
  return id != null ? `ID ${id}` : '—';
}

/** 给审核卡片补充提交人/审核人的可读名称，接口只返回 ID 时仍回退到 ID。 */
function reviewView(item) {
  return {
    ...item,
    writerLabel: personLabel(item.writerName, item.writer),
    passerLabel: personLabel(item.passerName, item.passer),
  };
}

function reviewedCard(item) {
  const view = reviewView(item);
  const approved = item.pass === 1;
  const card = element('details', null, 'result-card vehicle-reviewed');
  const summary = element('summary');
  const summaryRow = element('div', null, 'vehicle-reviewed-summary');
  summaryRow.append(
    element('span', titleFor(view), 'vehicle-reviewed-title'),
    element('span', approved ? '已通过' : '已驳回',
      'vehicle-status-badge vehicle-status-badge--' + (approved ? 'approved' : 'rejected')),
    element('span', [view.id, view.selfNo, view.plate].filter(Boolean).join(' · '), 'detail-label'),
  );
  summary.append(summaryRow);
  card.append(summary, fields(view, [
    ...primaryFields, ...detailFields, ['passerLabel', '审核人'], ['passTime', '审核时间'],
  ]));
  return card;
}

const session = requireAdminSession('/index.html', ['admin', VEHICLE_REVIEW_ROLE]);
if (session) setup(session);

function setup(session) {
  const byId = id => document.getElementById(id);
  const entrance = byId('reviewEntrance');
  const work = byId('reviewWorkArea');
  const access = byId('accessStatus');
  const login = byId('loginLink');
  const start = byId('startReviewBtn');
  const back = byId('reviewBackBtn');
  const reviewedList = byId('reviewedList');
  const reviewedStatus = byId('reviewedStatus');
  const reviewedCount = byId('reviewedCount');
  const reviewedMore = byId('moreReviewedBtn');
  const reviewedRetry = byId('retryReviewedBtn');
  const queueStatus = byId('queueStatus');
  const pendingRetry = byId('retryPendingBtn');
  const cardSlot = byId('reviewCard');
  let busy = false;
  let locked = false;
  let reviewedNext = null;
  let pendingNext = null;
  let queue = [];
  let processed = 0;

  const show = (node, visible) => node.classList.toggle('hidden', !visible);
  const disable = (node, disabled) => node.toggleAttribute('disabled', disabled);
  const focusButton = node => (node.shadowRoot?.querySelector('.inner-root') ?? node).focus();

  byId('adminEmailDisplay').textContent = session.email || getAdminEmail();
  byId('logoutBtn').addEventListener('click', () => {
    clearAdminSession();
    window.location.href = '/index.html';
  });
  login.addEventListener('click', clearAdminSession);

  async function request(path, options = {}) {
    const token = getAdminToken();
    const response = token ? await fetch(path, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
    }) : { status: 401 };
    if (response.status !== 401 && response.status !== 403) return response;
    locked = true;
    queue = [];
    reviewedList.replaceChildren();
    cardSlot.replaceChildren();
    show(entrance, false);
    show(work, false);
    show(access, true);
    show(login, response.status === 401);
    access.textContent = response.status === 401 ? '登录已失效，请重新登录。' : '当前账号无车辆审核权限。';
    access.focus();
    return response;
  }

  async function page(scope, after) {
    const params = new URLSearchParams({ scope });
    if (after) params.set('after', after);
    const response = await request(`${endpoint}?${params}`);
    if (!response.ok) throw new Error('车辆列表请求失败');
    const { items, next } = await response.json();
    if (!Array.isArray(items) || !items.every(item => idPattern.test(item?.id)) ||
        (next !== null && (typeof next !== 'string' || !idPattern.test(next) || next === after))) {
      throw new Error('车辆列表数据无效');
    }
    return { items, next };
  }

  async function loadReviewed(append = false) {
    if (busy || locked) return;
    busy = true;
    disable(start, true);
    disable(reviewedMore, true);
    show(reviewedRetry, false);
    reviewedStatus.textContent = '正在加载已审核车辆…';
    try {
      const { items, next } = await page('reviewed', append ? reviewedNext : null);
      if (!append) reviewedList.replaceChildren();
      const cards = items.map(reviewedCard);
      reviewedList.append(...cards);
      reviewedNext = next;
      reviewedCount.textContent = `${next ? '已加载 ' : ''}${reviewedList.childElementCount} 条`;
      reviewedStatus.textContent = reviewedList.childElementCount ? '' : '暂无已审核车辆。';
      show(reviewedMore, !!next);
      if (append) cards[0]?.querySelector('summary')?.focus();
    } catch {
      if (!locked) {
        reviewedStatus.textContent = '已审核车辆加载失败，请重试。';
        show(reviewedRetry, !append);
        show(reviewedMore, append);
      }
    } finally {
      busy = false;
      disable(start, locked);
      disable(reviewedMore, locked);
    }
  }

  function renderPending(message = '') {
    const item = queue[0];
    if (!item) {
      cardSlot.replaceChildren();
      show(cardSlot, false);
      queueStatus.textContent = message || (processed ? `已处理 ${processed} 条车辆，当前队列已完成。` : '暂无待审核车辆。');
      queueStatus.focus();
      return;
    }
    const view = reviewView(item);
    const card = element('hcw-card');
    const title = element('h2', titleFor(view), 'vehicle-review-title');
    title.tabIndex = -1;
    const header = element('hcw-card-title', null, 'card-title-row');
    const remaining = `${processed + 1} / ${processed + queue.length}${pendingNext ? '+' : ''}`;
    header.append(title, element('span', remaining, 'meta-count'));
    const extra = element('details', null, 'vehicle-review-details');
    extra.append(element('summary', '更多车辆资料与提交信息'), fields(view, detailFields));
    const actions = element('div', null, 'review-actions');
    for (const [decision, label] of [['approve', '通过'], ['reject', '驳回']]) {
      const button = element('hcw-button', label, 'btn-min-lg');
      button.setAttribute('flat', '');
      if (decision === 'approve') button.setAttribute('primary', '');
      else button.setAttribute('variant', 'danger');
      button.addEventListener('click', () => decide(item, decision, label, button));
      actions.append(button);
    }
    card.append(header, fields(view, primaryFields), extra, actions);
    cardSlot.replaceChildren(card);
    queueStatus.textContent = message;
    show(cardSlot, true);
    title.focus();
  }

  async function loadPending(message = '') {
    if (busy || locked) return;
    busy = true;
    disable(back, true);
    show(cardSlot, false);
    show(pendingRetry, false);
    queueStatus.textContent = '正在加载待审核车辆…';
    try {
      const { items, next } = await page('pending', pendingNext);
      queue = items;
      pendingNext = next;
      renderPending(items.length ? message : '');
    } catch {
      if (!locked) {
        queueStatus.textContent = '待审核车辆加载失败，请重试。';
        show(pendingRetry, true);
        focusButton(pendingRetry);
      }
    } finally {
      busy = false;
      disable(back, false);
    }
  }

  async function decide(item, decision, label, button) {
    if (busy || locked || queue[0] !== item || !window.confirm(`确认${label}车辆 ${item.id}？`)) return;
    busy = true;
    disable(back, true);
    const buttons = cardSlot.querySelectorAll('hcw-button');
    buttons.forEach(node => disable(node, true));
    queueStatus.textContent = `正在${label}车辆 ${item.id}…`;
    let message;
    try {
      const response = await request(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, decision }),
      });
      if (response.ok) {
        processed++;
        message = `已${label}车辆 ${item.id}。`;
      } else if (response.status === 409) {
        message = `车辆 ${item.id} 已处理或已不存在。`;
      } else if (!locked) {
        queueStatus.textContent = `未能${label}车辆，请重试。`;
      }
    } catch {
      queueStatus.textContent = '网络连接失败，请重试。';
    } finally {
      busy = false;
      disable(back, false);
      buttons.forEach(node => disable(node, false));
    }
    if (locked) return;
    if (!message) {
      focusButton(button);
      return;
    }
    queue.shift();
    if (!queue.length && pendingNext) await loadPending(message);
    else renderPending(queue.length ? message : `${message} 当前队列已完成。`);
  }

  start.addEventListener('click', () => {
    if (busy || locked) return;
    pendingNext = null;
    queue = [];
    processed = 0;
    show(entrance, false);
    show(work, true);
    void loadPending();
  });
  back.addEventListener('click', async () => {
    if (busy || locked) return;
    show(work, false);
    cardSlot.replaceChildren();
    show(entrance, true);
    await loadReviewed();
    if (!locked) focusButton(start);
  });
  reviewedMore.addEventListener('click', () => loadReviewed(true));
  reviewedRetry.addEventListener('click', () => loadReviewed());
  pendingRetry.addEventListener('click', () => loadPending());
  void loadReviewed();
}
