/**
 * src/theme-accent.js
 * ─────────────────────────────────────────────────────────────
 * 管理台强调色（accent color）统一处理：
 *   · 与主站共享 localStorage 键 `mlttc-accent`
 *   · 向 html 内联写入 CSS 变量覆盖 --primary 家族
 *   · 根据颜色亮度自动选择 --on-primary 文字色，并根据当前明暗主题派生 --primary-ink
 */
export const ACCENT_STORAGE_KEY = 'mlttc-accent';

export function normalizeHex(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    return m ? '#' + m[1].toLowerCase() : null;
}

function hexToHsl(hex) {
    const m = normalizeHex(hex);
    if (!m) return null;
    const n = parseInt(m.slice(1), 16);
    const r = ((n >> 16) & 255) / 255;
    const g = ((n >> 8) & 255) / 255;
    const b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
            case r: h = ((g - b) / d + (g < b ? 6 : 0)); break;
            case g: h = (b - r) / d + 2; break;
            default: h = (r - g) / d + 4;
        }
        h *= 60;
    }
    return { h, s, l };
}

function hslToHex(h, s, l) {
    const f = (n) => {
        const k = (n + h / 30) % 12;
        const a = s * Math.min(l, 1 - l);
        const c = l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
        return Math.round(255 * c).toString(16).padStart(2, '0');
    };
    return '#' + f(0) + f(8) + f(4);
}

function hexToRgba(hex, alpha) {
    const m = normalizeHex(hex);
    if (!m) return `rgba(15,107,82,${alpha})`;
    const n = parseInt(m.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return `rgba(${r},${g},${b},${alpha})`;
}

function relativeLuminance(hex) {
    const m = normalizeHex(hex);
    if (!m) return 0;
    const n = parseInt(m.slice(1), 16);
    const channel = (v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

function isDarkTheme() {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark') return true;
    if (attr === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

const ACCENT_KEYS = [
    '--primary', '--primary-hl', '--primary-dark', '--primary-light',
    '--primary-bg', '--primary-surface', '--primary-ink',
    '--on-primary', '--on-primary-hl', '--link-color', '--shadow-focus'
];

export function clearAccentColor() {
    const html = document.documentElement;
    ACCENT_KEYS.forEach((key) => html.style.removeProperty(key));
}

export function applyAccentColor(hex) {
    const normalized = normalizeHex(hex);
    if (!normalized) { clearAccentColor(); return; }
    const hsl = hexToHsl(normalized);
    if (!hsl) { clearAccentColor(); return; }

    const dark = isDarkTheme();
    const hover = hslToHex(hsl.h, hsl.s, Math.min(1, hsl.l + 0.07));
    const pressed = hslToHex(hsl.h, hsl.s, Math.max(0, hsl.l - 0.08));
    const light = hslToHex(hsl.h, hsl.s, Math.min(1, hsl.l + 0.12));
    const onPrimary = relativeLuminance(normalized) > 0.48 ? '#08130f' : '#ffffff';
    const ink = hslToHex(hsl.h, hsl.s, dark ? Math.min(0.84, hsl.l + 0.18) : Math.max(0.22, hsl.l - 0.14));

    const set = (key, value) => document.documentElement.style.setProperty(key, value);
    set('--primary', normalized);
    set('--primary-hl', hover);
    set('--primary-dark', pressed);
    set('--primary-light', light);
    set('--primary-bg', hexToRgba(normalized, dark ? 0.18 : 0.12));
    set('--primary-surface', hexToRgba(normalized, dark ? 0.10 : 0.06));
    set('--primary-ink', ink);
    set('--on-primary', onPrimary);
    set('--on-primary-hl', onPrimary);
    set('--link-color', dark ? light : ink);
    set('--shadow-focus', hexToRgba(normalized, 0.32));
}

export function getStoredAccent() {
    try {
        return normalizeHex(localStorage.getItem(ACCENT_STORAGE_KEY));
    } catch {
        return null;
    }
}

export function setStoredAccent(hex) {
    const normalized = normalizeHex(hex);
    if (!normalized) { clearStoredAccent(); return; }
    try { localStorage.setItem(ACCENT_STORAGE_KEY, normalized); } catch { /* ignore */ }
    applyAccentColor(normalized);
}

export function clearStoredAccent() {
    try { localStorage.removeItem(ACCENT_STORAGE_KEY); } catch { /* ignore */ }
    clearAccentColor();
}
