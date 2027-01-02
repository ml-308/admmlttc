/**
 * src/pages/admin.js
 * ─────────────────────────────────────────────────────────────
 * 管理员主面板：展示管理员信息卡（昵称 / 邮箱 / 身份）与功能菜单。
 * 入口：/admin.html
 *
 * 依赖：src/core/auth.js（登录态守卫）、src/utils/role.js（身份文案）
 */
import { requireAdminSession, getAdminEmail, clearAdminSession, getAdminToken } from '../core/auth.js';
import { getRoleInfo } from '../utils/role.js';
import { VEHICLE_REVIEW_ROLE } from '../../lib/vehicle-review.mjs';

// ─── 登录态守卫 + 头部邮箱展示 ─────────────────────────────
const adminPayload = requireAdminSession('/index.html', ['admin', VEHICLE_REVIEW_ROLE]);
const vehicleOnly = adminPayload?.role === VEHICLE_REVIEW_ROLE;
if (adminPayload) {
  const el = document.getElementById('adminEmailDisplay');
  if (el) el.textContent = adminPayload.email || getAdminEmail();
}

// ─── DOM ────────────────────────────────────
const backBtn = document.getElementById('backBtn');
const logoutBtn = document.getElementById('logoutBtn');
const profileLoading = document.getElementById('profileLoading');
const profileContent = document.getElementById('profileContent');
const profileError = document.getElementById('profileError');
const profileName = document.getElementById('profileName');
const profileEmail = document.getElementById('profileEmail');
const profileRole = document.getElementById('profileRole');
const profileRoleText = document.getElementById('profileRoleText');
const profileAccountId = document.getElementById('profileAccountId');
const profileCity = document.getElementById('profileCity');
const profileRegDate = document.getElementById('profileRegDate');
const profileAvatar = document.getElementById('profileAvatar');
const vehicleReviewEntry = document.getElementById('vehicleReviewEntry');

if (vehicleOnly) {
  document.getElementById('adminStatsCard')?.classList.add('hidden');
  document.querySelectorAll('.dashboard-btn').forEach(btn => {
    if (btn !== vehicleReviewEntry) btn.classList.add('hidden');
  });
}

function initialOf(value) {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, 1).toUpperCase() : '管';
}

// ─── 加载管理员信息 ──────────────────────────
async function loadProfile() {
  const token = getAdminToken();
  if (!token) return;

  try {
    const res = await fetch('/api/profile', {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
      profileLoading.classList.add('hidden');
      profileError.classList.remove('hidden');
      return;
    }

    const data = await res.json();
    const user = data.user || data;

    const displayName = user.NAME || '未设置';
    profileName.textContent = displayName;
    profileEmail.textContent = user.email || '—';
    if (profileAccountId) profileAccountId.textContent = user.id ? String(user.id) : '—';
    if (profileCity) profileCity.textContent = user.city || '未设置';
    if (profileRegDate) profileRegDate.textContent = user.registertime || '—';
    if (profileAvatar) profileAvatar.textContent = initialOf(displayName !== '未设置' ? displayName : user.email);

    const headerName = document.getElementById('adminNameDisplay');
    if (headerName && displayName !== '未设置') headerName.textContent = displayName;
    const headerAvatar = document.getElementById('adminAvatar');
    if (headerAvatar) headerAvatar.textContent = initialOf(displayName !== '未设置' ? displayName : user.email);

    const role = getRoleInfo(user.adm);
    profileRole.textContent = role.text;
    profileRole.className = role.className;
    if (profileRoleText) profileRoleText.textContent = role.text;

    profileLoading.classList.add('hidden');
    profileContent.classList.remove('hidden');
  } catch {
    profileLoading.classList.add('hidden');
    profileError.classList.remove('hidden');
  }
}

// ─── 功能按钮跳转 ────────────────────────────
document.querySelectorAll('.dashboard-btn:not([disabled])').forEach(btn => {
  btn.addEventListener('click', () => {
    const href = btn.dataset.href;
    if (href) window.location.href = href;
  });
});

// ─── 退出登录 ────────────────────────────────
logoutBtn.addEventListener('click', () => {
  // 清理 admin_token / admin_email / admin_logged_in
  clearAdminSession();
  window.location.href = '/index.html';
});

// ─── 返回按钮（旧页面兼容，新版顶部导航已提供入口） ───
backBtn?.addEventListener('click', () => window.location.href = '/index.html');

// ─── 数据统计 ────────────────────────────────
async function loadStats() {
  const token = getAdminToken();
  const grid = document.getElementById('adminStatsGrid');
  if (!token || !grid) return;

  try {
    const res = await fetch('/api/admin-stats', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) {
      document.getElementById('adminStatsError')?.classList.remove('hidden');
      return;
    }

    const data = await res.json();
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    set('statUnreviewed', data.unreviewed ?? 0);
    set('statReviewed', data.reviewed ?? 0);
    set('statRejected', data.rejected ?? 0);
    set('statUsers', data.users ?? 0);
  } catch {
    document.getElementById('adminStatsError')?.classList.remove('hidden');
  }
}

// ─── 启动 ────────────────────────────────────
if (adminPayload) {
  loadProfile();
  if (!vehicleOnly) loadStats();
}
