// Informations matérielles / application : menu gauche, Paramètres (GPU) et À propos.
import { invoke } from '@tauri-apps/api/core';
import { $, escapeHtml, errorMessage } from './utils.js';
import { renderChangelog } from './changelog.js';
import { t, onLanguageChange } from './i18n.js';

let currentAppInfo = null;

export function getAppInfo() {
    return currentAppInfo;
}

function encoderPipeline(info) {
    switch (info.hw_encoder) {
        case 'h264_nvenc':
            return t('hw.pipeline.nvenc');
        case 'h264_qsv':
            return t('hw.pipeline.qsv');
        case 'h264_amf':
            return t('hw.pipeline.amf');
        default:
            return t('hw.pipeline.cpu');
    }
}

function renderSidebarChip(info) {
    const title = $('sbGpuTitle');
    const sub = $('sbGpuSub');
    if (!title || !sub) return;
    const hevc = info.hw_encoder_hevc || 'libx265';
    if (info.is_rtx) {
        title.innerHTML = `<span aria-hidden="true">✅</span> ${escapeHtml(t('hw.chip.rtx'))}`;
        sub.textContent = `${info.gpu_name || 'NVIDIA RTX'} · NVENC`;
    } else if (info.hw_encoder && info.hw_encoder !== 'libx264') {
        title.innerHTML = `<span aria-hidden="true">⚡</span> ${escapeHtml(t('hw.chip.accel'))}`;
        sub.textContent = `${info.gpu_name ? `${info.gpu_name} · ` : ''}${info.hw_encoder} / ${hevc}`;
    } else {
        title.innerHTML = `<span aria-hidden="true">💻</span> ${escapeHtml(t('hw.chip.cpu'))}`;
        sub.textContent = 'libx264 / libx265';
    }
}

/** État initial (avant la première réponse du backend), dans la langue courante. */
function renderPendingHardware() {
    const title = $('sbGpuTitle');
    if (title) title.innerHTML = `<span aria-hidden="true">⏳</span> ${escapeHtml(t('hw.chip.detecting'))}`;
    const name = $('hwGpuName');
    if (name) name.textContent = t('hw.detecting');
    const rtx = $('hwRtxStatus');
    if (rtx) rtx.innerHTML = `<span class="status st-warn">⏳ ${escapeHtml(t('hw.analyzing'))}</span>`;
}

/** Met à jour toutes les zones qui affichent la version, le GPU et le changelog. */
export function applyAppInfoToUi(info) {
    if (!info) return;
    currentAppInfo = info;
    const hevc = info.hw_encoder_hevc || 'libx265';
    const h264 = info.hw_encoder || 'libx264';
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };

    if (info.version) {
        set('sbVersion', `v${info.version}`);
        set('aboutVersionLine', `LGO Video Shrinker v${info.version}`);
        set('updInstalled', `v${info.version}`);
    }
    renderSidebarChip(info);

    set('hwGpuName', info.gpu_name || t('hw.noGpu'));
    const rtx = $('hwRtxStatus');
    if (rtx) {
        if (info.is_rtx) {
            rtx.innerHTML = `<span class="status st-done"><span aria-hidden="true">✅</span> ${escapeHtml(t('hw.rtxActive'))}</span>`;
        } else if (info.hw_encoder && info.hw_encoder !== 'libx264') {
            rtx.innerHTML = `<span class="status st-todo"><span aria-hidden="true">⚡</span> ${escapeHtml(t('hw.accel', { encoder: h264 }))}</span>`;
        } else {
            rtx.innerHTML = `<span class="status st-warn"><span aria-hidden="true">💻</span> ${escapeHtml(t('hw.cpuSoft'))}</span>`;
        }
    }
    const encoders = $('hwEncoders');
    if (encoders) encoders.innerHTML = `<code>${escapeHtml(h264)}</code> · <code>${escapeHtml(hevc)}</code>`;
    set('hwPipeline', encoderPipeline(info));
    set('aboutGpuSummary', t('hw.aboutSummary', { gpu: info.gpu_name || t('hw.noGpuShort'), h264, hevc }));

    if (info.changelog_markdown) renderChangelog(info.changelog_markdown);
}

onLanguageChange(() => {
    const result = $('hwProbeResult');
    if (result) result.textContent = '';
    const text = $('reprobeText');
    if (text && !$('reprobeGpuBtn')?.disabled) text.textContent = t('hw.detectBtn');
    if (currentAppInfo) applyAppInfoToUi(currentAppInfo);
    else renderPendingHardware();
});

export async function loadAppInfo() {
    const info = await invoke('get_app_info');
    applyAppInfoToUi(info);
    return info;
}

/**
 * Relance la détection GPU / encodeurs (bouton « Détecter GPU RTX » et menu natif).
 * @param {(level: string, msg: string) => void} log
 */
export async function reprobeHardware(log = () => {}) {
    const btn = $('reprobeGpuBtn');
    const text = $('reprobeText');
    const result = $('hwProbeResult');
    if (btn?.disabled) return;
    if (btn) btn.disabled = true;
    if (text) text.textContent = t('hw.detecting');
    if (result) result.textContent = '';

    try {
        log('INFO', t('hw.logStart'));
        const info = await invoke('probe_hardware');
        applyAppInfoToUi(info);
        if (info.is_rtx) {
            log('SUCCESS', t('hw.logRtx', { gpu: info.gpu_name, encoder: info.hw_encoder }));
            if (result) result.textContent = t('hw.resultRtx', { gpu: info.gpu_name });
        } else {
            log('INFO', t('hw.logDone', { gpu: info.gpu_name || 'N/A', encoder: info.hw_encoder }));
            if (result) result.textContent = t('hw.resultDone', { encoder: info.hw_encoder, gpu: info.gpu_name ? ` (${info.gpu_name})` : '' });
        }
    } catch (error) {
        console.error('Erreur probe_hardware:', error);
        log('ERROR', t('hw.logFail', { error: errorMessage(error) }));
        if (result) result.textContent = t('hw.resultFail', { error: errorMessage(error) });
    } finally {
        if (btn) btn.disabled = false;
        if (text) text.textContent = t('hw.detectBtn');
    }
}
