import { clearAdminSession, getAdminEmail, getAdminToken, requireAdminSession } from '../core/auth.js';
import { VEHICLE_REVIEW_ROLE } from '../../lib/vehicle-review.mjs';
import {
  VEHICLE_META_FIELDS, VEHICLE_REVIEW_FIELDS, appendVehicleSections, createMetaRow,
  vehicleStatus, vehicleTitle, vehicleView,
} from '../utils/vehicle-display.js';

const BACK_PAGE = '/admin-vehicles.html';
const session = requireAdminSession('/index.html', ['admin', VEHICLE_REVIEW_ROLE]);
if (session) init(session);

function init(session) {
  const byId = id => document.getElementById(id);
  const loading = byId('detail-loading');
  const error = byId('detail-error');
  const errorText = byId('detail-error-text');
  const content = byId('detail-content');
  const sections = byId('detail-sections');
  const meta = byId('detail-meta');
  const badge = byId('detail-status');

  const show = (node, visible) => node.classList.toggle('hidden', !visible);

  byId('adminEmailDisplay').textContent = session.email || getAdminEmail();
  byId('back-btn')?.addEventListener('click', () => { window.location.href = BACK_PAGE; });
  byId('detail-back-btn').addEventListener('click', () => { window.location.href = BACK_PAGE; });
  byId('logoutBtn')?.addEventListener('click', () => { clearAdminSession(); window.location.href = '/index.html'; });
  byId('detail-retry-btn').addEventListener('click', loadDetail);

  function showError(message) {
    show(loading, false);
    show(content, false);
    errorText.textContent = message;
    show(error, true);
  }

  function renderDetail(item) {
    const view = vehicleView(item);
    const status = vehicleStatus(item);

    byId('detail-title').textContent = vehicleTitle(view);
    byId('detail-id').textContent = `#${view.id}`;
    badge.textContent = status.text;
    badge.className = `vehicle-status-badge vehicle-status-badge--${status.key}`;

    sections.replaceChildren();
    appendVehicleSections(sections, view, { card: true });

    meta.replaceChildren();
    for (const [key, label] of [...VEHICLE_META_FIELDS, ...VEHICLE_REVIEW_FIELDS]) {
      meta.append(createMetaRow(label, view[key]));
    }

    show(loading, false);
    show(error, false);
    show(content, true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function loadDetail() {
    const id = new URLSearchParams(window.location.search).get('id');
    if (!id) {
      showError('缺少车辆ID参数');
      return;
    }
    if (!/^\d{12}$/.test(id)) {
      showError('车辆 ID 应为 12 位数字');
      return;
    }

    show(loading, true);
    show(error, false);
    show(content, false);

    try {
      const response = await fetch(`/api/admin-vehicles?id=${encodeURIComponent(id)}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: { Authorization: `Bearer ${getAdminToken()}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) throw new Error('登录已过期，请重新登录');
        if (response.status === 403) throw new Error('当前账号无车辆审核权限');
        throw new Error(data.error || data.message || `加载失败（HTTP ${response.status}）`);
      }
      const json = await response.json();
      if (!json.success || !json.data) throw new Error(json.message || '找不到车辆数据');
      renderDetail(json.data);
    } catch (e) {
      showError(e.message || '无法加载车辆详情');
    }
  }

  loadDetail();
}
