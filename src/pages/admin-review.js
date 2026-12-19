/**
 * src/pages/admin-review.js
 * ─────────────────────────────────────────────────────────────
 * 管理员 —— 时刻表审核页：逐条审核待审核时刻表，并管理已审核记录。
 * 入口：/admin-review.html
 *
 * 依赖：src/core/auth.js（登录态守卫）、src/utils/toast.js（轻提示）
 */
import { requireAdminSession, getAdminEmail, getAdminToken, clearAdminSession } from '../core/auth.js';
import { showMessage } from '../utils/toast.js';

// ─── 登录态守卫 + 头部邮箱展示 ─────────────────────────────
const adminPayload = requireAdminSession();
if (adminPayload) {
  const el = document.getElementById('adminEmailDisplay');
  if (el) el.textContent = adminPayload.email || getAdminEmail();
}

// ─── DOM ────────────────────────────────────
const backBtn = document.getElementById('backBtn');
const logoutBtn = document.getElementById('logoutBtn');

const startReviewBtn = document.getElementById('startReviewBtn');
const reviewEntrance = document.getElementById('reviewEntrance');
const reviewWorkArea = document.getElementById('reviewWorkArea');
const reviewLoading = document.getElementById('reviewLoading');
const reviewEmpty = document.getElementById('reviewEmpty');
const reviewEmptyText = document.getElementById('reviewEmptyText');
const reviewBackBtn = document.getElementById('reviewBackBtn');
const reviewCard = document.getElementById('reviewCard');
const reviewProgress = document.getElementById('reviewProgress');
const approveBtn = document.getElementById('approveBtn');
const rejectBtn = document.getElementById('rejectBtn');

const reviewedList = document.getElementById('reviewedList');
const reviewedLoading = document.getElementById('reviewedLoading');
const reviewedEmpty = document.getElementById('reviewedEmpty');
const reviewedCount = document.getElementById('reviewedCount');

const reviewTitle = document.getElementById('reviewTitle');
const rvTime1 = document.getElementById('rvTime1');
const rvTime2 = document.getElementById('rvTime2');
const rvId = document.getElementById('rvId');
const rvCity = document.getElementById('rvCity');
const rvWay = document.getElementById('rvWay');
const rvStart = document.getElementById('rvStart');
const rvEnd = document.getElementById('rvEnd');
const rvSpecial = document.getElementById('rvSpecial');
const rvStartTime = document.getElementById('rvStartTime');
const rvWriter = document.getElementById('rvWriter');
const rvWriteTime = document.getElementById('rvWriteTime');

const adminEmail = getAdminEmail();

// ─── 审核队列状态 ────────────────────────────
let reviewQueue = [];   // 待审核时刻表列表
let reviewIndex = 0;    // 当前展示下标
let processing = false; // 防止重复点击

// ─── 工具 ────────────────────────────────────
// 轻提示 showMessage 已抽到 src/utils/toast.js（见文件顶部 import）

/**
 * 构造审核接口的鉴权头（/api/admin 服务端要求 Authorization: Bearer <JWT>）。
 * @param {Record<string, string>} [extra] 需合并的额外头（如 Content-Type）
 * @returns {Record<string, string>|null} token 缺失时返回 null
 */
function adminAuthHeaders(extra = {}) {
  const token = getAdminToken();
  if (!token) return null;
  return { 'Authorization': `Bearer ${token}`, ...extra };
}

// ─── 渲染当前待审核时刻表详情（参考 mlttc 搜索详情页） ──
function renderTimeChips(container, timeStr) {
  container.innerHTML = '';
  if (timeStr === 'Remove') {
    const chip = document.createElement('span');
    chip.className = 'detail-time-chip';
    chip.textContent = '线路已撤销';
    container.appendChild(chip);
    return;
  }
  if (!timeStr || timeStr === 'unknown') {
    const chip = document.createElement('span');
    chip.className = 'detail-time-chip';
    chip.textContent = '未填写或无发车班次';
    container.appendChild(chip);
    return;
  }
  const parts = String(timeStr).split(/[\t\n\r]+/).map(t => t.trim()).filter(t => t);
  if (parts.length > 0) {
    parts.forEach(t => {
      const chip = document.createElement('span');
      chip.className = 'detail-time-chip';
      chip.textContent = t;
      container.appendChild(chip);
    });
  } else {
    const chip = document.createElement('span');
    chip.className = 'detail-time-chip';
    chip.textContent = '未填写或无发车班次';
    container.appendChild(chip);
  }
}

function fillReviewItem(item) {
  reviewTitle.textContent = `${item.CITY || '未知'} · ${item.WAY || '未知'}`;
  rvId.textContent = '#' + item.ID;
  rvCity.textContent = item.CITY || '未知';
  rvWay.textContent = item.WAY || '未知';
  rvStart.textContent = item.START || '未知';
  rvEnd.textContent = item.END || '未知';
  rvSpecial.textContent = (item.SPECIAL && item.SPECIAL !== '无') ? item.SPECIAL : '无';
  rvStartTime.textContent = (!item.STARTTIME || item.STARTTIME === '1000-1-1') ? '执行时间未知' : item.STARTTIME;
  rvWriter.textContent = item.WRITER_NAME || item.WRITER || '未知';
  rvWriteTime.textContent = item.WRITETIME || '未知';
  // 发车时间（参考 mlttc 搜索详情页）
  renderTimeChips(rvTime1, item.TIMEONE);
  renderTimeChips(rvTime2, item.TIMETWO);
}

function showReviewItem() {
  reviewProgress.textContent = `第 ${reviewIndex + 1} 条 / 共 ${reviewQueue.length} 条`;
  fillReviewItem(reviewQueue[reviewIndex]);
  reviewLoading.classList.add('hidden');
  reviewEmpty.classList.add('hidden');
  reviewCard.classList.remove('hidden');
  approveBtn.disabled = false;
  rejectBtn.disabled = false;
}

function showEmpty(text) {
  reviewLoading.classList.add('hidden');
  reviewCard.classList.add('hidden');
  reviewEmptyText.textContent = text;
  reviewEmpty.classList.remove('hidden');
}

function backToEntrance() {
  reviewWorkArea.classList.add('hidden');
  reviewEntrance.classList.remove('hidden');
  reviewLoading.textContent = '加载中...';
  reviewLoading.classList.remove('hidden');
  reviewEmpty.classList.add('hidden');
  reviewCard.classList.add('hidden');
  reviewQueue = [];
  reviewIndex = 0;
  processing = false;
  // 审核后已审核列表可能变化，重新加载
  loadReviewed();
}

// ─── 已审核时刻表（卡片，点击进入详情；不提供删除） ─────────
function createReviewedCard(item) {
  const card = document.createElement('div');
  card.className = 'result-item';
  card.dataset.id = item.ID;
  const header = document.createElement('div');
  header.className = 'result-item-header';
  const id = document.createElement('span');
  id.className = 'result-item-id';
  id.textContent = `#${item.ID ?? ''}`;
  const route = document.createElement('span');
  route.className = 'result-item-route';
  route.textContent = `${item.CITY || '?'} · ${item.WAY || '?'}`;
  header.append(id, route);
  const body = document.createElement('div');
  body.className = 'result-item-body';
  const stations = document.createElement('div');
  stations.className = 'result-item-stations';
  for (const [label, value, className] of [
    ['起点', item.START, 'station-name'],
    ['→', '', 'station-arrow'],
    ['终点', item.END, 'station-name']
  ]) {
    if (className !== 'station-arrow') {
      const caption = document.createElement('span');
      caption.className = 'station-label';
      caption.textContent = label;
      stations.appendChild(caption);
    }
    const field = document.createElement('span');
    field.className = className;
    field.textContent = className === 'station-arrow' ? label : (value || '?');
    stations.appendChild(field);
  }
  body.appendChild(stations);
  if (item.SPECIAL && item.SPECIAL !== '无') {
    const note = document.createElement('div');
    note.className = 'result-item-note';
    note.textContent = item.SPECIAL;
    body.appendChild(note);
  }
  const meta = document.createElement('div');
  meta.className = 'result-item-meta';
  for (const text of [
    `执行: ${(!item.STARTTIME || item.STARTTIME === '1000-1-1') ? '未知' : item.STARTTIME}`,
    `作者: ${item.WRITER_NAME || item.WRITER || '未知'}`,
    `写入: ${item.WRITETIME || '未知'}`,
    `审核: ${item.PASSER || '管理员'}`
  ]) {
    const field = document.createElement('span');
    field.textContent = text;
    meta.appendChild(field);
  }
  body.appendChild(meta);
  card.append(header, body);
  card.addEventListener('click', () => { window.location.href = `/admin-detail.html?id=${encodeURIComponent(item.ID)}`; });
  return card;
}

function loadReviewed() {
  reviewedLoading.classList.remove('hidden');
  reviewedEmpty.classList.add('hidden');
  reviewedList.innerHTML = '';

  const headers = adminAuthHeaders();
  if (!headers) {
    reviewedLoading.textContent = '登录已失效，请重新登录';
    return;
  }

  fetch('/api/admin', { credentials: 'include', headers })
    .then(res => {
      if (res.status === 401 || res.status === 403) throw new Error('登录已失效，请重新登录');
      if (!res.ok) throw new Error('加载失败，请重试');
      return res.json().catch(() => ({}));
    })
    .then(json => {
      reviewedLoading.classList.add('hidden');
      const reviewed = (json.success && Array.isArray(json.reviewed)) ? json.reviewed : [];
      reviewedCount.textContent = reviewed.length + ' 条';
      if (reviewed.length === 0) {
        reviewedEmpty.classList.remove('hidden');
        return;
      }
      reviewed.forEach(item => reviewedList.appendChild(createReviewedCard(item)));
    })
    .catch(err => {
      // 保留 loading 元素可见，避免鉴权/网络失败时列表静默空白
      reviewedLoading.textContent = (err && err.message) ? err.message : '加载失败，请重试';
    });
}

// 说明：管理员不具备删除时刻表的能力——前端已移除删除入口，后端也不再提供 DELETE 接口。

function nextReview() {
  reviewIndex++;
  if (reviewIndex >= reviewQueue.length) {
    showEmpty('所有待审核时刻表已处理完毕');
  } else {
    showReviewItem();
  }
  processing = false;
}

// ─── 开始审核：加载并逐条展示未审核时刻表 ─────
startReviewBtn.addEventListener('click', async () => {
  reviewEntrance.classList.add('hidden');
  reviewWorkArea.classList.remove('hidden');
  reviewCard.classList.add('hidden');
  reviewEmpty.classList.add('hidden');
  reviewLoading.classList.remove('hidden');
  reviewLoading.textContent = '加载中...';

  try {
    const headers = adminAuthHeaders();
    if (!headers) {
      reviewLoading.textContent = '登录已失效，请重新登录';
      showMessage('登录已失效，请重新登录', true);
      return;
    }

    const res = await fetch('/api/admin', { credentials: 'include', headers });
    const json = await res.json().catch(() => ({}));
    const unreviewed = (res.ok && json.success) ? (json.unreviewed || []) : [];

    if (unreviewed.length === 0) {
      showEmpty('暂无待审核时刻表');
    } else {
      reviewQueue = unreviewed;
      reviewIndex = 0;
      showReviewItem();
    }
  } catch (e) {
    console.error('加载审核数据失败:', e);
    reviewLoading.textContent = '加载失败，请重试';
    showMessage('加载数据失败', true);
  }
});

// ─── 通过 ────────────────────────────────────
approveBtn.addEventListener('click', async () => {
  if (processing) return;
  processing = true;
  approveBtn.disabled = true;
  rejectBtn.disabled = true;

  const item = reviewQueue[reviewIndex];
  if (!item) { processing = false; return; }

  try {
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: item.ID, passer: adminEmail, pass: 1 })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showMessage(data.error || '操作失败', true);
      processing = false;
      approveBtn.disabled = false;
      rejectBtn.disabled = false;
      return;
    }
    showMessage('已通过', false);
    nextReview();
  } catch {
    showMessage('网络错误', true);
    processing = false;
    approveBtn.disabled = false;
    rejectBtn.disabled = false;
  }
});

// ─── 驳回 ────────────────────────────────────
rejectBtn.addEventListener('click', async () => {
  if (processing) return;
  processing = true;
  approveBtn.disabled = true;
  rejectBtn.disabled = true;

  const item = reviewQueue[reviewIndex];
  if (!item) { processing = false; return; }

  try {
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: item.ID, passer: adminEmail, action: 'reject' })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      showMessage(d.error || '操作失败', true);
      processing = false;
      approveBtn.disabled = false;
      rejectBtn.disabled = false;
      return;
    }
    showMessage('已驳回', false);
    nextReview();
  } catch {
    showMessage('网络错误', true);
    processing = false;
    approveBtn.disabled = false;
    rejectBtn.disabled = false;
  }
});

// ─── 无待审核 / 处理完毕 → 返回时刻表审核页面 ──
reviewBackBtn.addEventListener('click', backToEntrance);

// ─── 导航 ────────────────────────────────────
backBtn.addEventListener('click', () => window.location.href = '/admin.html');

logoutBtn.addEventListener('click', () => {
  // 清理 admin_token / admin_email / admin_logged_in
  clearAdminSession();
  window.location.href = '/admin-login.html';
});

// ─── 初始加载：展示已审核时刻表 ──────────────
loadReviewed();
