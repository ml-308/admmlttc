/**
 * src/auth-header.js
 * ─────────────────────────────────────────────────────────────
 * 管理端公共头部脚本（所有管理页以 `<script type="module">` 引入）。
 *
 * 职责：
 *   1. 引入 admin-shell.js（头像/导航角色适配/页头滚动投影）
 *   2. 深/浅色主题初始化与切换（localStorage 记忆 `mlttc-theme`）
 *   3. 强调色恢复（与主站共享 `mlttc-accent`，逻辑见 theme-accent.js）
 */
import './admin-shell.js';
import { applyAccentColor, getStoredAccent } from './theme-accent.js';

function getEffectiveTheme() {
  const html = document.documentElement;
  const attr = html.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function updateToggleButtonIcon(theme) {
  const btn = document.getElementById('themeToggleBtn');
  if (!btn) return;
  btn.textContent = theme === 'dark' ? '☀️' : '🌙';
  btn.setAttribute('aria-label', theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('mlttc-theme', theme); } catch { /* ignore */ }
  updateToggleButtonIcon(theme);
  // 强调色的文字色/ink 取决于明暗主题，切换后重新派生一次
  applyAccentColor(getStoredAccent());
  window.dispatchEvent(new CustomEvent('admin-theme-change', { detail: { theme } }));
}

function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('mlttc-theme'); } catch { /* ignore */ }
  const sys = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  applyTheme(saved === 'dark' || saved === 'light' ? saved : sys);
}

function bindThemeToggle() {
  const btn = document.getElementById('themeToggleBtn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const next = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    btn.classList.add('spinning');
    setTimeout(() => btn.classList.remove('spinning'), 400);
  });
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  let saved = null;
  try { saved = localStorage.getItem('mlttc-theme'); } catch { /* ignore */ }
  if (!saved) applyTheme(e.matches ? 'dark' : 'light');
});

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  bindThemeToggle();
});
