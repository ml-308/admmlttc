/**
 * src/admin-shell.js
 * ─────────────────────────────────────────────────────────────
 * 管理台公共外壳增强（由 src/auth-header.js 引入，全站生效）：
 *   1. 头部用户信息兜底：邮箱、头像首字（页面脚本可继续覆盖）
 *   2. 车辆审核角色（vehicle-review）只保留有权限的导航入口
 *   3. 页头滚动后的分隔投影状态
 */
import { getAdminEmail, getAdminToken, parseJwtPayload } from './core/auth.js';
import { VEHICLE_REVIEW_ROLE } from '../lib/vehicle-review.mjs';

function initialOf(value) {
  const text = String(value ?? '').trim();
  if (!text) return '管';
  return text.slice(0, 1).toUpperCase();
}

function syncHeaderUser() {
  const payload = parseJwtPayload(getAdminToken() || '');
  const email = getAdminEmail() || payload?.email || '';
  const emailEl = document.getElementById('adminEmailDisplay');
  if (emailEl && !emailEl.textContent.trim()) emailEl.textContent = email;

  const nameEl = document.getElementById('adminNameDisplay');
  const nameText = nameEl?.textContent.trim() || '';
  const avatarEl = document.getElementById('adminAvatar');
  if (avatarEl) avatarEl.textContent = initialOf(nameText && nameText !== '管理员' ? nameText : email);
}

function applyRoleNav() {
  const payload = parseJwtPayload(getAdminToken() || '');
  if (payload?.role !== VEHICLE_REVIEW_ROLE) return;
  document.querySelectorAll('.admin-nav a[data-nav]').forEach((link) => {
    const nav = link.getAttribute('data-nav');
    if (['review', 'reports', 'users'].includes(nav)) link.hidden = true;
  });
}

function bindHeaderScroll() {
  const header = document.querySelector('.admin-header');
  if (!header) return;
  const update = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
  update();
  window.addEventListener('scroll', update, { passive: true });
}

function initShell() {
  syncHeaderUser();
  applyRoleNav();
  bindHeaderScroll();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initShell, { once: true });
} else {
  initShell();
}

export { syncHeaderUser };
