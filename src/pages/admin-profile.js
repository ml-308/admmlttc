/**
 * src/pages/admin-profile.js
 * ─────────────────────────────────────────────────────────────
 * 管理员个人信息面板：账号资料、资料修改、当前会话、权限范围与界面外观。
 * 入口：/admin-profile.html
 */
import {
  requireAdminSession, getAdminEmail, getAdminToken, clearAdminSession, parseJwtPayload
} from '../core/auth.js';
import { getRoleInfo } from '../utils/role.js';
import { showMessage } from '../utils/toast.js';
import { VEHICLE_REVIEW_ROLE } from '../../lib/vehicle-review.mjs';
import {
  applyAccentColor, getStoredAccent, setStoredAccent, clearStoredAccent, normalizeHex
} from '../theme-accent.js';

const ACCENT_PRESETS = [
  { hex: '#0f6b52', label: '松绿' },
  { hex: '#2f6feb', label: '海蓝' },
  { hex: '#0e7490', label: '青' },
  { hex: '#7c3aed', label: '紫' },
  { hex: '#b45309', label: '琥珀' },
  { hex: '#b4342a', label: '红' },
];

const session = requireAdminSession('/index.html', ['admin', VEHICLE_REVIEW_ROLE]);
const $ = (id) => document.getElementById(id);

let loadedUser = null;
let saveBusy = false;
let remainingTimer = null;

if (session) initProfile(session);

function initialOf(value) {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, 1).toUpperCase() : '管';
}

function setText(id, text) {
  const el = $(id);
  if (el) el.textContent = text == null || text === '' ? '—' : String(text);
}

function initProfile(payload) {
  const headerEmail = $('adminEmailDisplay');
  if (headerEmail) headerEmail.textContent = payload.email || getAdminEmail();

  bindEditForm();
  bindSession(payload);
  bindAppearance();
  loadProfile();
}

/* ─── 账号资料 ─────────────────────────────── */

async function loadProfile() {
  const token = getAdminToken();
  if (!token) return;
  try {
    const res = await fetch('/api/profile', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (res.status === 401) {
      clearAdminSession();
      window.location.href = '/index.html';
      return;
    }
    if (!res.ok) throw new Error('profile request failed');
    const data = await res.json();
    loadedUser = data.user || data;
    renderProfile(loadedUser);
  } catch {
    $('profileLoading')?.classList.add('hidden');
    $('profileError')?.classList.remove('hidden');
  }
}

function renderProfile(user) {
  const displayName = user.NAME || '未设置';
  const role = getRoleInfo(user.adm);

  $('profileLoading')?.classList.add('hidden');
  $('profileError')?.classList.add('hidden');
  $('profileContent')?.classList.remove('hidden');

  setText('profileName', displayName);
  setText('profileEmail', user.email);
  setText('profileAccountId', user.id);
  setText('profileCity', user.city || '未设置');
  setText('profileRegDate', user.registertime);

  const roleEl = $('profileRole');
  if (roleEl) {
    roleEl.textContent = role.text;
    roleEl.className = role.className;
  }

  const avatar = $('profileAvatar');
  if (avatar) avatar.textContent = initialOf(displayName !== '未设置' ? displayName : user.email);
  const headerName = $('adminNameDisplay');
  if (headerName && displayName !== '未设置') headerName.textContent = displayName;
  const headerAvatar = $('adminAvatar');
  if (headerAvatar) headerAvatar.textContent = initialOf(displayName !== '未设置' ? displayName : user.email);

  const nameInput = $('nameInput');
  const cityInput = $('cityInput');
  if (nameInput) {
    nameInput.value = user.NAME || '';
    nameInput.placeholder = user.NAME || '输入新昵称';
  }
  if (cityInput) {
    cityInput.value = user.city || '';
    cityInput.placeholder = user.city || '输入所在城市';
  }

  renderPermissions(user);
}

function renderPermissions(user) {
  const list = $('permissionList');
  if (!list) return;
  const role = getRoleInfo(user.adm);
  const vehicleOnly = session?.role === VEHICLE_REVIEW_ROLE;
  const fullAdmin = !vehicleOnly && (role.key === 'admin' || role.key === 'station');

  const items = [
    { name: '时刻表审核与处置', on: fullAdmin },
    { name: '车辆审核与车辆反馈处置', on: fullAdmin || vehicleOnly },
    { name: '错误报告核实与处置', on: fullAdmin },
    { name: '用户信息查看', on: fullAdmin },
    { name: '修改本人昵称与所在地', on: true },
  ];

  list.replaceChildren();
  for (const item of items) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'permission-name';
    name.textContent = item.name;
    const state = document.createElement('span');
    state.className = `permission-state ${item.on ? 'is-on' : 'is-off'}`;
    state.textContent = item.on ? '可用' : '不可用';
    li.append(name, state);
    list.append(li);
  }

  if (vehicleOnly) {
    document.querySelectorAll('.profile-quick-links a[data-nav]').forEach((link) => {
      if (['review', 'reports', 'users'].includes(link.getAttribute('data-nav'))) link.hidden = true;
    });
  }
}

function showProfileMsg(text, kind = '') {
  const msg = $('profileMsg');
  if (!msg) return;
  msg.textContent = text;
  msg.className = 'profile-msg' + (kind ? ' is-' + kind : '');
}

function bindEditForm() {
  const form = $('profileEditForm');
  const saveBtn = $('saveProfileBtn');
  const resetBtn = $('resetProfileBtn');

  const submit = async (event) => {
    event?.preventDefault?.();
    if (saveBusy) return;

    const nameInput = $('nameInput');
    const cityInput = $('cityInput');
    const name = (nameInput?.value || '').trim();
    const city = (cityInput?.value || '').trim();

    if (!name) { showProfileMsg('昵称不能为空', 'error'); nameInput?.focus(); return; }
    if (name.includes('@')) { showProfileMsg('昵称不能包含 @ 字符', 'error'); nameInput?.focus(); return; }
    if ([...name].length > 6) { showProfileMsg('昵称不能超过 6 个字符', 'error'); nameInput?.focus(); return; }
    if ([...city].length > 6) { showProfileMsg('所在地不能超过 6 个字符', 'error'); cityInput?.focus(); return; }

    saveBusy = true;
    saveBtn?.setAttribute('disabled', '');
    showProfileMsg('正在保存…');
    try {
      const token = getAdminToken();
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name, city }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearAdminSession();
        window.location.href = '/index.html';
        return;
      }
      if (!res.ok) throw new Error(data.error || data.message || '保存失败，请稍后重试');
      loadedUser = data.user || loadedUser;
      if (loadedUser) renderProfile(loadedUser);
      showProfileMsg('资料已保存', 'success');
      showMessage('资料已保存', false);
    } catch (error) {
      const message = error?.message || '保存失败，请稍后重试';
      showProfileMsg(message, 'error');
      showMessage(message, true);
    } finally {
      saveBusy = false;
      saveBtn?.removeAttribute('disabled');
    }
  };

  saveBtn?.addEventListener('click', submit);
  form?.addEventListener('submit', submit);
  resetBtn?.addEventListener('click', () => {
    if (!loadedUser) return;
    const nameInput = $('nameInput');
    const cityInput = $('cityInput');
    if (nameInput) nameInput.value = loadedUser.NAME || '';
    if (cityInput) cityInput.value = loadedUser.city || '';
    showProfileMsg('已恢复为当前保存的资料');
  });
}

/* ─── 当前会话 ─────────────────────────────── */

function formatDateTime(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false });
}

function formatRemaining(seconds) {
  const ms = seconds * 1000 - Date.now();
  if (ms <= 0) return '已过期，请重新登录';
  const totalMinutes = Math.floor(ms / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小时`);
  if (days === 0) parts.push(`${minutes} 分钟`);
  return parts.join(' ');
}

function bindSession(payload) {
  const roleLabel = payload.role === VEHICLE_REVIEW_ROLE ? '车辆审核员' : '管理员 / 站长';
  setText('profileJwtRole', roleLabel);
  setText('sessionRole', roleLabel);
  setText('sessionExpiry', formatDateTime(Number(payload.exp)));

  const updateRemaining = () => setText('sessionRemaining', formatRemaining(Number(payload.exp)));
  updateRemaining();
  remainingTimer = setInterval(updateRemaining, 30000);
  window.addEventListener('beforeunload', () => clearInterval(remainingTimer));

  const logout = () => {
    clearAdminSession();
    window.location.href = '/index.html';
  };
  $('profileLogoutBtn')?.addEventListener('click', logout);
  $('logoutBtn')?.addEventListener('click', logout);
}

/* ─── 界面外观 ─────────────────────────────── */

function currentTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function renderThemeChoices() {
  const theme = currentTheme();
  document.querySelectorAll('.theme-choice[data-theme-choice]').forEach((btn) => {
    const active = btn.getAttribute('data-theme-choice') === theme;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function setTheme(theme) {
  if (theme !== 'light' && theme !== 'dark') return;
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('mlttc-theme', theme); } catch { /* ignore */ }
  const toggle = $('themeToggleBtn');
  if (toggle) {
    toggle.textContent = theme === 'dark' ? '☀️' : '🌙';
    toggle.setAttribute('aria-label', theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
  }
  applyAccentColor(getStoredAccent());
  renderThemeChoices();
}

function flashAccentMsg(text, isError = false) {
  const msg = $('accentMsg');
  if (!msg) return;
  msg.textContent = text;
  msg.className = 'profile-msg ' + (isError ? 'is-error' : 'is-success');
  clearTimeout(flashAccentMsg._t);
  flashAccentMsg._t = setTimeout(() => {
    if (msg) { msg.textContent = ''; msg.className = 'profile-msg'; }
  }, 2000);
}

function renderAccentSwatches() {
  const wrap = $('accentSwatches');
  if (!wrap) return;
  const current = getStoredAccent();
  wrap.replaceChildren();

  for (const preset of ACCENT_PRESETS) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'accent-swatch';
    dot.title = preset.label;
    dot.setAttribute('aria-label', `强调色：${preset.label}`);
    dot.style.background = preset.hex;
    if (current && normalizeHex(preset.hex) === current) {
      dot.style.boxShadow = `0 0 0 2px var(--bg-card), 0 0 0 4px ${preset.hex}`;
    }
    dot.addEventListener('click', () => {
      setStoredAccent(preset.hex);
      const picker = $('accentCustom');
      if (picker) picker.value = preset.hex;
      renderAccentSwatches();
      flashAccentMsg(`已应用「${preset.label}」`);
    });
    wrap.append(dot);
  }

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'accent-reset';
  reset.textContent = '恢复默认';
  reset.addEventListener('click', () => {
    clearStoredAccent();
    const picker = $('accentCustom');
    if (picker) picker.value = '#0f6b52';
    renderAccentSwatches();
    flashAccentMsg('已恢复默认强调色');
  });
  wrap.append(reset);

  const picker = $('accentCustom');
  if (picker && current) picker.value = current;
}

function bindAppearance() {
  renderThemeChoices();
  window.addEventListener('admin-theme-change', renderThemeChoices);
  document.querySelectorAll('.theme-choice[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => setTheme(btn.getAttribute('data-theme-choice')));
  });

  renderAccentSwatches();
  const picker = $('accentCustom');
  picker?.addEventListener('input', () => {
    if (/^#[0-9a-f]{6}$/i.test(picker.value)) {
      setStoredAccent(picker.value);
      renderAccentSwatches();
    }
  });
  picker?.addEventListener('change', () => flashAccentMsg(`已应用自定义颜色 ${picker.value}`));
}
