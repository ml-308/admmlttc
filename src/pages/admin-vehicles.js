import { clearAdminSession, getAdminEmail, getAdminToken, requireAdminSession } from '../core/auth.js';
import { VEHICLE_REVIEW_ROLE } from '../../lib/vehicle-review.mjs';
import { showMessage } from '../utils/toast.js';
import { showPrompt } from '/lib/ui/popup.mjs';
import {
  VEHICLE_META_FIELDS, appendVehicleSections, createMetaRow, element,
  vehicleStatus, vehicleTitle, vehicleView,
} from '../utils/vehicle-display.js';

const endpoint = '/api/admin-vehicles';
const idPattern = /^\d{12}$/;

/** 已审核车辆卡片：点击进入车辆详情页，结构与已审核时刻表卡片一致。 */
function createReviewedCard(item) {
  const view = vehicleView(item);
  const status = vehicleStatus(item);
  const card = element('div', null, 'result-item');
  card.dataset.id = item.id ?? '';

  const header = element('div', null, 'result-item-header');
  const heading = element('div', null, 'vehicle-card-heading');
  heading.append(
    element('span', vehicleTitle(view), 'result-item-route'),
    element('span', status.text, `vehicle-status-badge vehicle-status-badge--${status.key}`),
  );
  header.append(element('span', `#${item.id ?? ''}`, 'result-item-id'), heading);

  const body = element('div', null, 'result-item-body');
  const summary = element('div', null, 'result-item-stations');
  const addField = (label, value) => {
    summary.append(element('span', label, 'station-label'), element('span', value || '?', 'station-name'));
  };
  addField('自编号', view.selfNo);
  addField('车牌', view.plate);
  addField('VIN', view.vin);
  body.append(summary);

  if (view.remark && view.remark !== '无') {
    body.append(element('div', view.remark, 'result-item-note'));
  }

  const meta = element('div', null, 'result-item-meta');
  for (const text of [
    `提交: ${view.writerLabel}`,
    `写入: ${view.writeTime || '未知'}`,
    `审核: ${status.text}`,
    `审核人: ${view.passerLabel}`,
    `审核时间: ${view.passTime || '—'}`,
  ]) {
    meta.append(element('span', text));
  }
  body.append(meta);

  card.append(header, body);
  card.addEventListener('click', () => {
    window.location.href = `/admin-vehicle-detail.html?id=${encodeURIComponent(item.id)}`;
  });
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
  const reviewBackBtn = byId('reviewBackBtn');
  const reviewLoading = byId('reviewLoading');
  const reviewEmpty = byId('reviewEmpty');
  const reviewEmptyText = byId('reviewEmptyText');
  const reviewCard = byId('reviewCard');

  const reviewedList = byId('reviewedList');
  const reviewedLoading = byId('reviewedLoading');
  const reviewedEmpty = byId('reviewedEmpty');
  const reviewedCount = byId('reviewedCount');
  const reviewedMore = byId('moreReviewedBtn');
  const reviewedRetry = byId('retryReviewedBtn');
  const reportsStatus = byId('vehicleReportsStatus');
  const reportsList = byId('vehicleReportsList');
  const reportsFilter = byId('vehicleReportsFilter');
  const reportsMore = byId('moreVehicleReportsBtn');
  const reportsRetry = byId('retryVehicleReportsBtn');
  let reportsNext = null;
  let reportsBusy = false;

  let busy = false;
  let locked = false;
  let reviewedNext = null;
  let reviewQueue = [];
  let reviewIndex = 0;
  let processing = false;
  let approveBtn = null;
  let rejectBtn = null;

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
    reviewQueue = [];
    reviewIndex = 0;
    processing = false;
    reviewedNext = null;
    reviewedList.replaceChildren();
    reviewCard.replaceChildren();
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
    if (!append) {
      show(reviewedLoading, true);
      reviewedLoading.textContent = '加载中...';
      show(reviewedEmpty, false);
    }
    try {
      const { items, next } = await page('reviewed', append ? reviewedNext : null);
      if (!append) reviewedList.replaceChildren();
      reviewedList.append(...items.map(createReviewedCard));
      reviewedNext = next;
      reviewedCount.textContent = `${next ? '已加载 ' : ''}${reviewedList.childElementCount} 条`;
      show(reviewedLoading, false);
      show(reviewedEmpty, reviewedList.childElementCount === 0);
      if (reviewedList.childElementCount === 0) reviewedEmpty.textContent = '暂无已审核车辆';
      show(reviewedMore, Boolean(next));
    } catch {
      if (!locked) {
        show(reviewedLoading, true);
        reviewedLoading.textContent = '加载失败，请重试';
        show(reviewedEmpty, false);
        show(reviewedRetry, !append);
        show(reviewedMore, append);
      }
    } finally {
      busy = false;
      disable(start, locked);
      disable(reviewedMore, locked);
    }
  }

  async function loadPendingQueue() {
    const items = [];
    let after = null;
    for (;;) {
      const pageData = await page('pending', after);
      items.push(...pageData.items);
      if (!pageData.next) break;
      after = pageData.next;
    }
    return items;
  }

  function showEmpty(text) {
    reviewLoading.classList.add('hidden');
    reviewCard.classList.add('hidden');
    reviewEmptyText.textContent = text;
    reviewEmpty.classList.remove('hidden');
  }

  function setReviewButtonsDisabled(disabled) {
    if (approveBtn) disable(approveBtn, disabled);
    if (rejectBtn) disable(rejectBtn, disabled);
  }

  function createPendingCard(item) {
    const view = vehicleView(item);
    const card = element('hcw-card');
    const header = element('hcw-card-title', null, 'card-title-row');
    header.append(
      element('span', vehicleTitle(view)),
      element('span', `第 ${reviewIndex + 1} 条 / 共 ${reviewQueue.length} 条`, 'meta-count'),
    );
    card.append(header);

    const sections = element('div', null, 'vehicle-sections mt-sm');
    appendVehicleSections(sections, view);
    card.append(sections);

    const meta = element('div', null, 'mt-xl');
    for (const [key, label] of VEHICLE_META_FIELDS) meta.append(createMetaRow(label, view[key]));
    card.append(meta);

    const actions = element('div', null, 'review-actions');
    approveBtn = element('hcw-button', '通过', 'btn-min-lg');
    approveBtn.setAttribute('flat', '');
    approveBtn.setAttribute('primary', '');
    rejectBtn = element('hcw-button', '驳回', 'btn-min-lg');
    rejectBtn.setAttribute('flat', '');
    rejectBtn.setAttribute('variant', 'danger');
    approveBtn.addEventListener('click', () => decide('approve', approveBtn));
    rejectBtn.addEventListener('click', () => decide('reject', rejectBtn));
    actions.append(approveBtn, rejectBtn);
    card.append(actions);
    return card;
  }

  function showReviewItem() {
    const item = reviewQueue[reviewIndex];
    if (!item) return;
    approveBtn = null;
    rejectBtn = null;
    reviewCard.replaceChildren(createPendingCard(item));
    reviewLoading.classList.add('hidden');
    reviewEmpty.classList.add('hidden');
    reviewCard.classList.remove('hidden');
  }

  function nextReview() {
    reviewIndex++;
    processing = false;
    if (reviewIndex >= reviewQueue.length) {
      showEmpty('所有待审核车辆已处理完毕');
    } else {
      showReviewItem();
    }
  }

  async function decide(action, button) {
    if (processing || locked) return;
    const item = reviewQueue[reviewIndex];
    if (!item) return;
    processing = true;
    setReviewButtonsDisabled(true);
    try {
      const response = await request(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, decision: action }),
      });
      if (locked) return;
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showMessage(data.error || '操作失败', true);
        processing = false;
        setReviewButtonsDisabled(false);
        focusButton(button);
        return;
      }
      showMessage(action === 'approve' ? '已通过' : '已驳回', false);
      nextReview();
    } catch {
      if (locked) return;
      showMessage('网络错误', true);
      processing = false;
      setReviewButtonsDisabled(false);
      focusButton(button);
    }
  }

  start.addEventListener('click', async () => {
    if (busy || locked) return;
    busy = true;
    approveBtn = null;
    rejectBtn = null;
    processing = false;
    show(entrance, false);
    show(work, true);
    show(reviewCard, false);
    show(reviewEmpty, false);
    show(reviewLoading, true);
    reviewLoading.textContent = '加载中...';
    try {
      const items = await loadPendingQueue();
      if (locked) return;
      if (items.length === 0) {
        showEmpty('暂无待审核车辆');
      } else {
        reviewQueue = items;
        reviewIndex = 0;
        showReviewItem();
      }
    } catch {
      if (!locked) {
        reviewLoading.textContent = '加载失败，请重试';
        showMessage('加载数据失败', true);
      }
    } finally {
      busy = false;
    }
  });

  reviewBackBtn.addEventListener('click', () => {
    if (busy || locked) return;
    show(work, false);
    reviewCard.replaceChildren();
    approveBtn = null;
    rejectBtn = null;
    reviewQueue = [];
    reviewIndex = 0;
    processing = false;
    show(entrance, true);
    void loadReviewed();
  });

  reviewedMore.addEventListener('click', () => loadReviewed(true));
  reviewedRetry.addEventListener('click', () => loadReviewed());

  async function loadReports(append = false) {
    if (reportsBusy || locked) return;
    reportsBusy = true;
    reportsMore.setAttribute('disabled', '');
    reportsRetry.classList.add('hidden');
    reportsStatus.textContent = '反馈加载中…';
    const status = reportsFilter.value;
    const params = new URLSearchParams({ scope: 'reports', status, limit: '20' });
    if (append && reportsNext) params.set('after', reportsNext);
    try {
      const response = await request(`${endpoint}?${params}`);
      if (!response.ok) throw new Error(`反馈查询失败（HTTP ${response.status}）`);
      const { items, next } = await response.json();
      if (!Array.isArray(items) || (next !== null && typeof next !== 'string')) throw new Error('反馈响应格式无效');
      if (!append) reportsList.replaceChildren();
      for (const report of items) {
        const row = element('section', null, 'vehicle-section');
        const vehicleSummary = [report.city, report.company, report.branch, report.model, report.plate].filter(Boolean).join(' · ');
        row.append(element('strong', `反馈 #${report.id} · ${vehicleSummary || (report.vehicleId ? '关联车辆已删除' : '车辆未知')}`));
        row.append(element('p', report.content));
        row.append(element('small', `车辆 ID ${report.vehicleId || '—'} · 报告人 ${report.reporterName || report.userId} · ${report.writeTime}`));
        const reportState = report.workflowStatus === 'completed' ? '修改已通过并已通知报告用户'
          : report.workflowStatus === 'dismissed' ? '反馈未采纳'
            : report.workflowStatus === 'author-action' ? '等待作者修改'
              : report.workflowStatus === 'author-resubmitted' ? '作者已提交，待复核'
            : report.workflowStatus === 'author-action' ? '等待作者修改' : '待管理员审核';
        row.append(element('small', `状态：${reportState}`));
        if (report.workflowStatus === 'completed' || report.workflowStatus === 'dismissed') {
          row.append(element('small', `处理时间 ${report.resolvedTime || '—'}${report.resolveNote ? ` · ${report.resolveNote}` : ''}`));
        } else if (!['author-action', 'completed', 'dismissed'].includes(report.workflowStatus)) {
          const actions = element('div', null, 'review-actions');
          const decisions = report.workflowStatus === 'author-resubmitted'
            ? [['verified', '修改通过并上线'], ['needs-changes', '仍需修改']]
            : [['verified', '核实并通知作者'], ['not-actionable', '不采纳']];
          for (const [decision, label] of decisions) {
            const button = element('hcw-button', label);
            button.setAttribute('flat', '');
            if (decision === 'verified') button.setAttribute('primary', '');
            button.addEventListener('click', async () => {
              if (button.hasAttribute('disabled')) return;
              let note = '';
              if (decision !== 'not-actionable') {
                const input = await showPrompt({
                  text: '填写给用户的审核结果/转交说明（最多 500 字）：',
                  buttons: ['提交', '取消'], button_style: ['primary', ''], input_is_area: true,
                  input_attrs: { maxlength: '500', placeholder: '例如：已核实，问题已转交车辆资料维护人员处理' }
                });
                if (input === null) return;
                note = input.trim();
              }
              button.setAttribute('disabled', '');
              try {
                const result = await request(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'resolve-report', reportId: report.id, decision, note }) });
                if (!result.ok) throw new Error(`反馈审核失败（HTTP ${result.status}）`);
                reportsNext = null;
                await loadReports();
                showMessage('反馈审核完成', false);
              } catch (error) {
                showMessage(error.message, true);
                button.removeAttribute('disabled');
              }
            });
            actions.append(button);
          }
          row.append(actions);
        }
        reportsList.append(row);
      }
      reportsNext = next;
      reportsStatus.textContent = reportsList.childElementCount ? `已显示 ${reportsList.childElementCount} 条反馈` : '暂无符合条件的车辆反馈';
      reportsMore.classList.toggle('hidden', !next);
    } catch (error) {
      reportsStatus.textContent = error.message || '反馈加载失败，请重试';
      reportsRetry.classList.remove('hidden');
      reportsMore.classList.toggle('hidden', !append);
    } finally {
      reportsBusy = false;
      reportsMore.removeAttribute('disabled');
    }
  }

  reportsFilter.addEventListener('change', () => { reportsNext = null; void loadReports(); });
  reportsMore.addEventListener('click', () => loadReports(true));
  reportsRetry.addEventListener('click', () => loadReports(Boolean(reportsList.childElementCount && reportsNext)));

  void loadReviewed();
  void loadReports();
}
