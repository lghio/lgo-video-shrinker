// Cumul historique des économies d'espace (localStorage) et son affichage
// (menu gauche, écran À propos, écran Paramètres).
import { $, formatNumber, formatPercent } from './utils.js';
import { readItem, writeItem } from './prefs.js';
import { t, tn, onLanguageChange } from './i18n.js';

const STORAGE_LIFETIME_STATS = 'lifetimeCompressionStats';
const GB = 1073741824;

const EMPTY_STATS = () => ({ videosCount: 0, bytesSaved: 0, originalBytes: 0, compressedBytes: 0, lastUpdated: null });

export function getLifetimeStats() {
    try {
        const raw = readItem(STORAGE_LIFETIME_STATS);
        if (!raw) return EMPTY_STATS();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return EMPTY_STATS();
        return {
            videosCount: Math.max(0, Number(parsed.videosCount) || 0),
            bytesSaved: Math.max(0, Number(parsed.bytesSaved) || 0),
            originalBytes: Math.max(0, Number(parsed.originalBytes) || 0),
            compressedBytes: Math.max(0, Number(parsed.compressedBytes) || 0),
            lastUpdated: typeof parsed.lastUpdated === 'string' ? parsed.lastUpdated : null,
        };
    } catch {
        return EMPTY_STATS();
    }
}

export function recordLifetimeCompression(origSizeGb, compSizeGb) {
    const origBytes = Math.max(0, Math.round((Number(origSizeGb) || 0) * GB));
    const compBytes = Math.max(0, Math.round((Number(compSizeGb) || 0) * GB));
    const savedBytes = origBytes - compBytes;
    if (savedBytes <= 0) return;

    const stats = getLifetimeStats();
    stats.videosCount += 1;
    stats.bytesSaved += savedBytes;
    stats.originalBytes += origBytes;
    stats.compressedBytes += compBytes;
    stats.lastUpdated = new Date().toISOString();
    writeItem(STORAGE_LIFETIME_STATS, JSON.stringify(stats));
    renderLifetimeStats();
}

export function resetLifetimeStats() {
    writeItem(STORAGE_LIFETIME_STATS, JSON.stringify(EMPTY_STATS()));
    renderLifetimeStats();
}

export function renderLifetimeStats() {
    const stats = getLifetimeStats();
    const savedGb = `${formatNumber(stats.bytesSaved / GB)} GB`;
    const videos = tn('life.video', stats.videosCount);
    const reduction = stats.originalBytes > 0 ? (stats.bytesSaved / stats.originalBytes) * 100 : 0;

    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    set('sbLifetimeGb', savedGb);
    set('sbLifetimeSub', t('life.sub', { videos }));
    set('settingsLifetime', t('life.settings', { gb: savedGb, videos }));
    set('aboutLifetimeSummary', `${savedGb} (${videos})`);
    set('aboutLifetimeReductionPct', stats.originalBytes > 0 ? `−${formatPercent(reduction, 1)}` : '—');
}

onLanguageChange(renderLifetimeStats);
