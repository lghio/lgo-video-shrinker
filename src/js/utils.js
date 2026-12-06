// Utilitaires partagés (formatage, échappement HTML, toasts).

import { getLanguage, getLocale, t } from './i18n.js';

export const $ = (id) => document.getElementById(id);

export function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function errorMessage(err) {
    if (typeof err === 'string') return err;
    return err?.message || String(err);
}

export function formatDuration(seconds) {
    const s = Math.max(0, Number(seconds) || 0);
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    const secs = Math.floor(s % 60);
    if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
    if (minutes > 0) return `${minutes}m ${String(secs).padStart(2, '0')}s`;
    return `${secs}s`;
}

export function formatBitrate(bitsPerSecond) {
    return `${formatNumber(bitsPerSecond / 1000000)} Mbps`;
}

/** Nombre selon la langue de l'interface : 1,69 (fr) / 1.69 (en). */
export function formatNumber(value, digits = 2) {
    const fixed = (Number(value) || 0).toFixed(digits);
    return getLanguage() === 'fr' ? fixed.replace('.', ',') : fixed;
}

export function formatGb(value) {
    return `${formatNumber(value)} GB`;
}

/** Pourcentage : « 12 % » (fr, espace) / « 12% » (en). */
export function formatPercent(value, digits = 0) {
    return `${formatNumber(value, digits)}${getLanguage() === 'fr' ? ' %' : '%'}`;
}

export function formatDate(value, withTime = false) {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) {
        // Formats non ISO (ex. « 2026-11-28 10:00:00.0 +00:00:00 ») : on retient au moins la date.
        const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
        if (m) return getLanguage() === 'fr' ? `${m[3]}/${m[2]}/${m[1]}` : `${m[2]}/${m[3]}/${m[1]}`;
        return typeof value === 'string' ? value : null;
    }
    const locale = getLocale();
    const date = d.toLocaleDateString(locale);
    if (!withTime) return date;
    const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return t('date.atTime', { date, time });
}

export function normalizeSearch(str) {
    return String(str ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

export function basename(path) {
    return String(path ?? '').split(/[/\\]/).filter(Boolean).pop() || '';
}

const toastTimers = new WeakMap();

/**
 * Affiche un message dans une région live (`#toast` role=status ou `#toastError` role=alert).
 * @param {string} message
 * @param {{ error?: boolean, duration?: number }} [options]
 */
export function toast(message, { error = false, duration } = {}) {
    const el = $(error ? 'toastError' : 'toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimers.get(el));
    toastTimers.set(el, setTimeout(() => { el.hidden = true; }, duration ?? (error ? 7000 : 3500)));
}
