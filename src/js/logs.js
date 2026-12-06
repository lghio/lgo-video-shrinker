// Panneau de logs (server://log) : replié par défaut, dépliable, redimensionnable.
import { listen } from '@tauri-apps/api/event';
import { $, escapeHtml } from './utils.js';
import { readItem, writeItem } from './prefs.js';
import { t, onLanguageChange } from './i18n.js';

const STORAGE_PANEL_WIDTH = 'logPanelWidth';
const STORAGE_PANEL_COLLAPSED = 'logPanelCollapsed';
const MIN_WIDTH = 220;
const MAX_LINES = 500;
const STATUS_KEYS = { wait: 'logs.connecting', on: 'logs.connected', off: 'logs.disconnected' };

let autoScroll = true;
let statusKind = 'wait';

export function appendLog(level, msg) {
    const logBody = $('logBody');
    if (!logBody) return;
    const text = String(msg ?? '');
    const time = new Date().toTimeString().slice(0, 8);
    const effectiveLevel = text.includes('[PROGRESS]') ? 'PROGRESS'
        : /reussie|réussie|success/i.test(text) ? 'SUCCESS'
        : level;

    const entry = document.createElement('p');
    entry.className = `log-entry ${effectiveLevel}`;
    entry.innerHTML = `<time>${time}</time>${escapeHtml(text)}`;
    logBody.appendChild(entry);

    while (logBody.children.length > MAX_LINES) {
        logBody.removeChild(logBody.firstChild);
    }
    if (autoScroll) logBody.scrollTop = logBody.scrollHeight;
}

function setStatus(kind) {
    statusKind = kind;
    const el = $('logStatus');
    if (!el) return;
    el.className = `log-status ${kind}`;
    el.textContent = t(STATUS_KEYS[kind]);
}

export async function initLogListener() {
    const logBody = $('logBody');
    logBody?.addEventListener('scroll', () => {
        autoScroll = logBody.scrollHeight - logBody.scrollTop - logBody.clientHeight < 30;
    });
    try {
        await listen('server://log', (event) => {
            const data = event.payload;
            if (data) appendLog(data.level || 'INFO', data.msg || '');
        });
        setStatus('on');
        appendLog('INFO', t('logs.established'));
    } catch (err) {
        setStatus('off');
        console.warn('Listener server://log non disponible :', err);
    }
}

export function clearLogs() {
    const logBody = $('logBody');
    if (logBody) logBody.innerHTML = '';
    appendLog('INFO', t('logs.cleared'));
}

function setCollapsed(collapsed, persist = true) {
    const panel = $('logPanel');
    const btn = $('logToggleBtn');
    if (!panel || !btn) return;
    panel.classList.toggle('collapsed', collapsed);
    btn.textContent = collapsed ? '▶' : '◀';
    btn.setAttribute('aria-expanded', String(!collapsed));
    btn.setAttribute('aria-label', t(collapsed ? 'logs.show' : 'logs.hide'));
    if (persist) writeItem(STORAGE_PANEL_COLLAPSED, collapsed ? 'true' : 'false');
}

/** Initialise bouton de repli, effacement et séparateur (souris + clavier). */
export function initLogPanel() {
    const panel = $('logPanel');
    const splitter = $('logSplitter');
    if (!panel) return;

    $('logClearBtn')?.addEventListener('click', clearLogs);
    $('logToggleBtn')?.addEventListener('click', () => {
        setCollapsed(!panel.classList.contains('collapsed'));
    });

    // Replié par défaut ; l'état mémorisé n'est appliqué que s'il a été explicitement déplié.
    setCollapsed(readItem(STORAGE_PANEL_COLLAPSED) !== 'false', false);
    setStatus(statusKind);
    onLanguageChange(() => {
        setStatus(statusKind);
        setCollapsed(panel.classList.contains('collapsed'), false);
    });

    const saved = parseInt(readItem(STORAGE_PANEL_WIDTH), 10);
    if (saved && saved >= MIN_WIDTH) panel.style.width = `${saved}px`;

    if (!splitter) return;
    const maxWidth = () => Math.round(window.innerWidth * 0.6);
    const applyWidth = (px) => {
        const width = Math.min(Math.max(px, MIN_WIDTH), maxWidth());
        panel.style.width = `${width}px`;
        return width;
    };

    splitter.addEventListener('mousedown', (e) => {
        if (panel.classList.contains('collapsed')) return;
        const startX = e.clientX;
        const startWidth = panel.offsetWidth;
        document.body.classList.add('log-resizing');
        splitter.classList.add('dragging');

        const onMove = (ev) => applyWidth(startWidth + (startX - ev.clientX));
        const onUp = () => {
            document.body.classList.remove('log-resizing');
            splitter.classList.remove('dragging');
            writeItem(STORAGE_PANEL_WIDTH, String(panel.offsetWidth));
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        e.preventDefault();
    });

    splitter.addEventListener('keydown', (e) => {
        if (panel.classList.contains('collapsed')) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const delta = e.key === 'ArrowLeft' ? 24 : -24;
        writeItem(STORAGE_PANEL_WIDTH, String(applyWidth(panel.offsetWidth + delta)));
    });
}
