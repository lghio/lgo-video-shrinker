// Écran « Vérifier les mises à jour » + vérification automatique au démarrage.
// check() du plugin updater retourne null quand l'application est à jour (sans version ni date) :
// dans ce cas, get_latest_release_info() (backend) fournit version / date / notes de la dernière release.
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { $, escapeHtml, errorMessage, formatDate, formatNumber, toast } from './utils.js';
import { isNewerVersion } from './semver.js';
import { confirmDialog } from './ui.js';
import { t, onLanguageChange } from './i18n.js';

const REPO_URL = 'https://github.com/lghio/lgo-video-shrinker';

const state = {
    phase: 'idle',        // idle | checking | uptodate | available | error
    installed: null,
    latest: null,
    date: null,
    notes: null,
    checkedAt: null,
    errorRaw: '',
    detailsUnavailable: false,
    installable: false,
    installing: false,
};

let pendingUpdate = null;
let deps = { log: () => {}, getInstalledVersion: () => null, isCompressionRunning: () => false };

export function hasPendingUpdate() {
    return state.phase === 'available';
}

/** Ouvre un lien externe via plugin-opener (repli : window.open). */
export async function openExternal(url) {
    try {
        await openUrl(url);
    } catch {
        window.open(url, '_blank', 'noopener,noreferrer');
    }
}

function alertHtml(kind, icon, title, text) {
    return `<div class="alert ${kind}"><span class="ic" aria-hidden="true">${icon}</span><div><h2>${escapeHtml(title)}</h2>${text ? `<p>${escapeHtml(text)}</p>` : ''}</div></div>`;
}

function render() {
    const installed = state.installed || deps.getInstalledVersion();
    const v = (version) => (version ? `v${String(version).replace(/^v/i, '')}` : '—');
    const dateText = formatDate(state.date);
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };

    let status = '';
    switch (state.phase) {
        case 'checking':
            status = alertHtml('info', '⏳', t('upd.checkingTitle'), t('upd.checkingText'));
            break;
        case 'uptodate':
            status = alertHtml('ok', '✅', t('upd.uptodateTitle'), `${t('upd.uptodateText', { version: v(installed) })}${state.detailsUnavailable ? ` ${t('upd.detailsUnavailable')}` : ''}`);
            break;
        case 'available':
            status = alertHtml('info', '⬆️', t('upd.availableTitle', { version: v(state.latest) }),
                `${dateText ? t('upd.availablePublished', { date: dateText }) : ''}${t('upd.availableUsing', { version: v(installed) })}${state.installable ? '' : t('upd.availableManual')}`);
            break;
        case 'error':
            status = alertHtml('err', '⚠️', t('upd.errorTitle'), t('upd.errorText', { error: state.errorRaw }));
            break;
        default:
            status = '';
    }
    const statusEl = $('updStatus');
    if (statusEl) statusEl.innerHTML = status;

    set('updInstalled', v(installed));
    set('updLatest', state.phase === 'available' || state.phase === 'uptodate' ? v(state.latest || installed) : '—');
    set('updDate', dateText || '—');
    set('updLastCheck', state.checkedAt
        ? t('upd.checkedAt', { date: formatDate(state.checkedAt, true) })
        : (state.phase === 'checking' ? t('upd.checkingTitle') : t('upd.never')));

    const notesLink = $('updNotesLink');
    if (notesLink) {
        notesLink.href = state.latest && state.phase !== 'error'
            ? `${REPO_URL}/releases/tag/v${String(state.latest).replace(/^v/i, '')}`
            : `${REPO_URL}/releases/latest`;
    }
    const hasNotes = state.phase === 'available' && Boolean(state.notes);
    $('updNotesDt').hidden = !hasNotes;
    $('updNotesDd').hidden = !hasNotes;
    if (hasNotes) set('updNotes', state.notes);

    const checking = state.phase === 'checking';
    const checkBtn = $('updCheckBtn');
    if (checkBtn) checkBtn.disabled = checking || state.installing;
    set('updCheckText', checking ? t('upd.btnChecking') : t('upd.btnCheck'));
    const installBtn = $('updInstallBtn');
    if (installBtn) installBtn.hidden = !(state.phase === 'available' && state.installable);
    if (installBtn) installBtn.disabled = state.installing;

    const dot = $('updateDot');
    if (dot) dot.hidden = state.phase !== 'available';
}

/**
 * Vérifie si une nouvelle version est publiée sur GitHub Releases.
 * @param {boolean} isManual vrai si déclenché depuis l'écran (journalisation plus bavarde)
 */
export async function checkForAppUpdates(isManual = false) {
    if (state.phase === 'checking' || state.installing) return;
    const { log, getInstalledVersion } = deps;
    state.phase = 'checking';
    state.errorRaw = '';
    state.detailsUnavailable = false;
    render();

    try {
        if (isManual) log('INFO', t('upd.logChecking'));
        const update = await check();
        state.checkedAt = new Date();
        state.installed = update?.currentVersion || getInstalledVersion();

        if (update) {
            pendingUpdate = update;
            state.phase = 'available';
            state.latest = update.version;
            state.date = update.date ?? null;
            state.notes = update.body ?? null;
            state.installable = true;
            log('SUCCESS', t('upd.logAvailable', { version: update.version }));
            if (!isManual) toast(t('upd.toastAvailable', { version: update.version }), { duration: 8000 });
        } else {
            pendingUpdate = null;
            state.installable = false;
            state.latest = state.installed;
            state.date = null;
            state.notes = null;
            state.phase = 'uptodate';
            try {
                const info = await invoke('get_latest_release_info');
                if (info?.version) {
                    state.latest = info.version;
                    state.date = info.pub_date ?? null;
                    state.notes = info.notes ?? null;
                    if (state.installed && isNewerVersion(info.version, state.installed)) state.phase = 'available';
                }
            } catch (infoErr) {
                state.detailsUnavailable = true;
                console.warn('[Updater] get_latest_release_info indisponible :', infoErr);
            }
            log('INFO', state.phase === 'available'
                ? t('upd.logPublished', { version: state.latest })
                : t('upd.logUpToDate'));
        }
    } catch (err) {
        const msg = errorMessage(err);
        state.phase = 'error';
        state.checkedAt = new Date();
        state.errorRaw = msg;
        // En mode dev ou si aucune release n'est encore publiée, on journalise sobrement.
        log('INFO', t('upd.logRemoteUnavailable', { error: msg }));
    }
    render();
}

async function installUpdate() {
    if (!pendingUpdate || state.installing) return;
    const { log } = deps;
    if (deps.isCompressionRunning()) {
        const ok = await confirmDialog({
            title: t('upd.runningTitle'),
            message: t('upd.runningMessage'),
            okLabel: t('upd.runningOk'),
        });
        if (!ok) {
            $('updInstallBtn')?.focus();
            return;
        }
    }

    state.installing = true;
    render();
    const container = $('updProgressContainer');
    const bar = $('updProgressBar');
    const wrap = $('updProgressWrap');
    const statusText = $('updInstallStatus');
    if (container) container.hidden = false;
    const setPct = (pct) => {
        if (bar) bar.style.width = `${pct}%`;
        if (wrap) wrap.setAttribute('aria-valuenow', String(pct));
    };
    setPct(0);

    let downloaded = 0;
    let contentLength = 0;
    try {
        log('INFO', t('upd.logDownloading', { version: pendingUpdate.version }));
        await pendingUpdate.downloadAndInstall((event) => {
            switch (event.event) {
                case 'Started':
                    contentLength = event.data.contentLength || 0;
                    if (statusText) statusText.textContent = t('upd.downloadStarted');
                    break;
                case 'Progress': {
                    downloaded += event.data.chunkLength || 0;
                    const pct = contentLength > 0 ? Math.min(100, Math.round((downloaded / contentLength) * 100)) : 50;
                    setPct(pct);
                    if (statusText) statusText.textContent = t('upd.downloadProgress', { mb: formatNumber(downloaded / (1024 * 1024), 1), pct });
                    break;
                }
                case 'Finished':
                    setPct(100);
                    if (statusText) statusText.textContent = t('upd.installDone');
                    break;
                default:
            }
        });

        log('SUCCESS', t('upd.logInstalled'));
        try {
            await invoke('cleanup_all_compressions');
        } catch (cleanupErr) {
            console.warn('[Updater] Erreur cleanup_all_compressions:', cleanupErr);
        }
        await relaunch();
    } catch (err) {
        const msg = errorMessage(err);
        log('ERROR', t('upd.logInstallFail', { error: msg }));
        if (statusText) statusText.textContent = t('upd.installError', { error: msg });
        toast(t('upd.toastInstallFail', { error: msg }), { error: true });
        state.installing = false;
        render();
        $('updInstallBtn')?.focus();
    }
}

/**
 * @param {{ log: (level: string, msg: string) => void, getInstalledVersion: () => string|null, isCompressionRunning: () => boolean }} options
 */
export function initUpdater(options) {
    deps = { ...deps, ...options };
    $('updCheckBtn')?.addEventListener('click', () => checkForAppUpdates(true));
    $('updInstallBtn')?.addEventListener('click', installUpdate);

    // Liens externes (dépôt, notes de version) : ouverts via plugin-opener.
    document.addEventListener('click', (e) => {
        const link = e.target.closest?.('a[data-external]');
        if (!link) return;
        e.preventDefault();
        openExternal(link.href);
    });

    render();
    onLanguageChange(render);
    // Vérification automatique silencieuse au démarrage
    checkForAppUpdates(false);
}
