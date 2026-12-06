// Tableau compact des vidéos : rendu, tri/filtre/recherche, sélection et actions par ligne.
import { $, escapeHtml, formatDuration, formatBitrate, formatGb, formatNumber, formatPercent, normalizeSearch, basename } from './utils.js';
import { t, getLocale, onLanguageChange } from './i18n.js';

export const COMPRESSIBLE = ['todo', 'warn', 'cloud', 'skipped', 'error'];

let videos = [];
let hasScanned = false;
let onAction = () => {};
let onSelectionChange = () => {};
const filters = { query: '', status: 'all', sort: 'size' };

// ---------- État par vidéo ----------

/** Ajoute l'état d'interface (statut, sélection, progression) à une vidéo issue du scan. */
export function initVideoState(video) {
    const status = video.is_already_compressed ? 'done'
        : video.is_cloud_only ? 'cloud'
        : video.is_low_bitrate ? 'warn'
        : 'todo';
    const ext = video.extension || `.${String(video.name || '').split('.').pop()}`;
    video.extension = ext.toLowerCase().startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
    video.ui = { status, prevStatus: status, selected: status === 'todo', progress: 0, speed: null, eta: null, error: '' };
    return video;
}

const displayPath = (path) => String(path || '').replace(/^\\\\\?\\/, '');

function subfolder(video) {
    const rel = displayPath(video.relative_path || '');
    const parts = rel.split(/[/\\]/).filter(Boolean);
    parts.pop(); // retire le nom du fichier
    return parts.length > 0 ? parts.join('\\') : t('vt.root');
}

// ---------- Rendu d'une ligne ----------

function statusBadge(video) {
    const { status, progress, speed, eta } = video.ui;
    switch (status) {
        case 'todo':
            return `<span class="status st-todo"><span aria-hidden="true">🗜️</span> ${escapeHtml(t('vt.todo'))}</span>`;
        case 'warn':
            return `<span class="status st-warn" title="${escapeHtml(t('vt.warnTip'))}"><span aria-hidden="true">⚠️</span> ${escapeHtml(t('vt.warn'))}</span>`;
        case 'cloud':
            return `<span class="status st-warn" title="${escapeHtml(t('vt.cloudTip'))}"><span aria-hidden="true">☁️</span> ${escapeHtml(t('vt.cloud'))}</span>`;
        case 'skipped':
            return `<span class="status st-warn" title="${escapeHtml(t('vt.skippedTip'))}"><span aria-hidden="true">ℹ️</span> ${escapeHtml(t('vt.skipped'))}</span>`;
        case 'error':
            return `<span class="status st-err"><span aria-hidden="true">❌</span> ${escapeHtml(t('vt.error'))}</span>`;
        case 'done': {
            const red = video.reduction_percent;
            return `<span class="status st-done"><span aria-hidden="true">✅</span> ${escapeHtml(t('vt.done'))}${red != null ? ` −${formatPercent(Math.round(red))}` : ''}</span>`;
        }
        case 'deleted':
            return `<span class="status st-done"><span aria-hidden="true">♻️</span> ${escapeHtml(t('vt.deleted'))}</span>`;
        case 'progress': {
            const pct = Math.round(progress || 0);
            const parts = [formatPercent(pct)];
            if (speed != null && speed > 0) parts.push(`${formatNumber(speed, 1)}×`);
            if (eta != null) parts.push(`~${formatDuration(eta)}`);
            const label = pct === 0 && video.is_cloud_only ? t('vt.downloading') : parts.join(' · ');
            return `<span class="status st-todo"><span aria-hidden="true">⏳</span> ${escapeHtml(label)}</span>
                <div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${escapeHtml(t('vt.progressAria', { name: video.name }))}"><div style="width:${pct}%"></div></div>`;
        }
        default:
            return '';
    }
}

function subline(video) {
    const { status, error } = video.ui;
    if (status === 'error') {
        return `<div class="sub err" title="${escapeHtml(error)}">${escapeHtml(error || t('vt.errorUnknown'))}</div>`;
    }
    const cloud = video.is_cloud_only;
    const online = t('vt.online');
    const na = t('vt.na');
    const parts = [
        subfolder(video),
        video.duration ? formatDuration(video.duration) : (cloud ? online : na),
        video.resolution || (cloud ? online : na),
        video.bitrate ? formatBitrate(video.bitrate) : (cloud ? online : na),
    ];
    let tail = '';
    if ((status === 'done' || status === 'deleted') && video.compressed_path) {
        const size = video.compressed_size_gb != null ? ` (${formatGb(video.compressed_size_gb)})` : '';
        tail = `<span class="ok"> · → ${escapeHtml(basename(video.compressed_path))}${size}</span>`;
    }
    const text = parts.join(' · ');
    const fullTitle = `${text}${tail ? ` · → ${basename(video.compressed_path)}` : ''}\n${displayPath(video.path)}`;
    return `<div class="sub" title="${escapeHtml(fullTitle)}">${escapeHtml(text)}${tail}</div>`;
}

function iconBtn(act, i, icon, label, name, disabled = false) {
    const aria = t(disabled ? 'act.unavailable' : 'act.withName', { label, name });
    return `<button type="button" class="btn btn-sm btn-icon" data-act="${act}" data-i="${i}" title="${escapeHtml(label)}" aria-label="${escapeHtml(aria)}"${disabled ? ' disabled' : ''}><span aria-hidden="true">${icon}</span></button>`;
}

function actions(video, i) {
    const name = video.name;
    const play = iconBtn('play', i, '▶', t('act.playOriginal'), name);
    const playC = iconBtn('playc', i, '🎬', t('act.playCompressed'), name);
    const dir = iconBtn('dir', i, '📂', t('act.openFolder'), name);
    switch (video.ui.status) {
        case 'progress':
            return `${play}${dir}<button type="button" class="btn btn-sm btn-danger-outline" data-act="stop" data-i="${i}" aria-label="${escapeHtml(t('act.stopAria', { name }))}"><span aria-hidden="true">⏹️</span> ${escapeHtml(t('act.stop'))}</button>`;
        case 'done':
            return `${play}${playC}${dir}<button type="button" class="btn btn-sm btn-danger-outline" data-act="del" data-i="${i}" title="${escapeHtml(t('act.deleteOriginal'))}" aria-label="${escapeHtml(t('act.deleteAria', { name }))}"><span aria-hidden="true">🗑️</span><span class="lbl-wide" aria-hidden="true">${escapeHtml(t('act.deleteOriginalWide'))}</span></button>`;
        case 'deleted': {
            const disabledPlay = `<button type="button" class="btn btn-sm btn-icon" disabled title="${escapeHtml(t('act.originalDeleted'))}" aria-label="${escapeHtml(t('act.playDeletedAria', { name }))}"><span aria-hidden="true">▶</span></button>`;
            return `${disabledPlay}${playC}${dir}`;
        }
        case 'error':
            return `${play}${dir}<button type="button" class="btn btn-sm btn-success-outline" data-act="compress" data-i="${i}" aria-label="${escapeHtml(t('act.retryAria', { name }))}"><span aria-hidden="true">🔁</span> ${escapeHtml(t('act.retry'))}</button>`;
        default:
            return `${play}${dir}<button type="button" class="btn btn-sm btn-success-outline" data-act="compress" data-i="${i}" aria-label="${escapeHtml(t('act.compressAria', { name }))}"><span aria-hidden="true">🗜️</span> ${escapeHtml(t('act.compress'))}</button>`;
    }
}

function rowHtml(video, i) {
    const { status, selected } = video.ui;
    return `<tr class="s-${status}${selected ? ' is-selected' : ''}" data-i="${i}">
        <td><input type="checkbox" data-i="${i}" aria-label="${escapeHtml(t('vt.select', { name: video.name }))}"${selected ? ' checked' : ''}></td>
        <td class="fname"><div class="nm" title="${escapeHtml(video.name)}">${escapeHtml(video.name)}</div>${subline(video)}</td>
        <td class="num">${formatGb(video.size_gb)}</td>
        <td class="stat-cell">${statusBadge(video)}</td>
        <td class="act"><div class="grp">${actions(video, i)}</div></td>
    </tr>`;
}

// ---------- Filtre / tri ----------

const sorter = (a, b) => {
    if (filters.sort === 'name') return String(a.video.name).localeCompare(String(b.video.name), getLocale(), { sensitivity: 'base', numeric: true });
    if (filters.sort === 'dur') return (b.video.duration || 0) - (a.video.duration || 0);
    return (b.video.size_gb || 0) - (a.video.size_gb || 0);
};

function visibleItems() {
    const query = normalizeSearch(filters.query.trim());
    const items = videos
        .map((video, i) => ({ video, i }))
        .filter(({ video }) => {
            if (filters.status !== 'all' && video.ui.status !== filters.status) return false;
            if (!query) return true;
            return normalizeSearch(video.name).includes(query) || normalizeSearch(video.relative_path).includes(query);
        });
    items.sort(sorter);
    return items;
}

export function getVideos() {
    return videos;
}

export function getVideo(i) {
    return videos[i];
}

export function setScanned(value) {
    hasScanned = value;
}

export function setVideos(list) {
    videos = list;
    render();
}

function emptyMessage() {
    if (!hasScanned) return t('vt.empty.none');
    if (videos.length === 0) return t('vt.empty.noVideo');
    return t('vt.empty.noMatch');
}

function updateSelectAllState(items) {
    const selAll = $('selAll');
    if (!selAll) return;
    const selected = items.filter(({ video }) => video.ui.selected).length;
    selAll.checked = items.length > 0 && selected === items.length;
    selAll.indeterminate = selected > 0 && selected < items.length;
    selAll.disabled = items.length === 0;
}

/** Hauteur cumulée des zones sticky : les en-têtes de colonnes se calent juste dessous. */
export function updateStickyOffset() {
    const wrap = $('stickyWrap');
    if (wrap) document.documentElement.style.setProperty('--stick-h', `${wrap.offsetHeight}px`);
}

/** Reconstruit le tableau (le focus est conservé sur la même ligne/action quand c'est possible). */
export function render() {
    const body = $('videoList');
    if (!body) return;

    const active = document.activeElement;
    let restore = null;
    if (active && body.contains(active) && active.dataset?.i !== undefined) {
        restore = { i: active.dataset.i, act: active.dataset.act, checkbox: active.type === 'checkbox' };
    }

    const items = visibleItems();
    body.innerHTML = items.length > 0
        ? items.map(({ video, i }) => rowHtml(video, i)).join('')
        : `<tr><td colspan="5" class="empty">${escapeHtml(emptyMessage())}</td></tr>`;

    if (restore) {
        let target = restore.checkbox
            ? body.querySelector(`input[type="checkbox"][data-i="${restore.i}"]`)
            : body.querySelector(`button[data-act="${restore.act}"][data-i="${restore.i}"]:not([disabled])`);
        if (!target) target = body.querySelector(`tr[data-i="${restore.i}"] .grp > button:last-child:not([disabled])`);
        target?.focus({ preventScroll: true });
    }

    const total = videos.length;
    const countTh = $('countTh');
    if (countTh) countTh.textContent = total > 0 ? `(${items.length}/${total})` : '';
    const countLbl = $('countLbl');
    if (countLbl) countLbl.textContent = total > 0 ? t('list.shown', { shown: items.length, total }) : '';

    updateSelectAllState(items);
    updateStickyOffset();
    onSelectionChange();
}

/** Met à jour la seule cellule « Statut » d'une ligne (progression) sans reconstruire le tableau. */
export function updateProgress(i) {
    const video = videos[i];
    const row = $('videoList')?.querySelector(`tr[data-i="${i}"]`);
    if (!video || !row) return;
    const cell = row.querySelector('.stat-cell');
    if (cell) cell.innerHTML = statusBadge(video);
}

// ---------- Sélection ----------

function sortedIndices() {
    return videos
        .map((video, i) => ({ video, i }))
        .sort(sorter)
        .map(({ i }) => i);
}

export function getSelectionSummary() {
    const selected = [];
    const compressible = [];
    const deletable = [];
    let compressibleGb = 0;
    // Ordre d'affichage actuel : un lot est traité dans l'ordre du tri choisi.
    sortedIndices().forEach((i) => {
        const video = videos[i];
        if (!video.ui.selected) return;
        selected.push(i);
        if (COMPRESSIBLE.includes(video.ui.status)) {
            compressible.push(i);
            compressibleGb += video.size_gb || 0;
        }
        if (video.ui.status === 'done') deletable.push(i);
    });
    return { selected, compressible, deletable, compressibleGb };
}

function setSelectionAndRender(predicate) {
    videos.forEach((video, i) => { video.ui.selected = predicate(video, i); });
    render();
}

export function initVideoTable({ onRowAction, onSelection }) {
    onAction = onRowAction;
    onSelectionChange = onSelection;

    const body = $('videoList');
    body.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-act]');
        if (!btn || btn.disabled) return;
        onAction(btn.dataset.act, Number(btn.dataset.i), btn);
    });
    body.addEventListener('change', (e) => {
        if (!e.target.matches('input[type="checkbox"][data-i]')) return;
        const video = videos[Number(e.target.dataset.i)];
        if (!video) return;
        video.ui.selected = e.target.checked;
        e.target.closest('tr')?.classList.toggle('is-selected', e.target.checked);
        updateSelectAllState(visibleItems());
        onSelectionChange();
    });

    $('selAll').addEventListener('change', (e) => {
        const visible = new Set(visibleItems().map(({ i }) => i));
        const checked = e.target.checked;
        videos.forEach((video, i) => { if (visible.has(i)) video.ui.selected = checked; });
        render();
    });
    $('deselAll').addEventListener('click', () => setSelectionAndRender(() => false));
    $('selTodo').addEventListener('click', () => setSelectionAndRender((video) => video.ui.status === 'todo'));

    $('searchInput').addEventListener('input', (e) => { filters.query = e.target.value; render(); });
    $('statusFilter').addEventListener('change', (e) => { filters.status = e.target.value; render(); });
    $('sortSelect').addEventListener('change', (e) => { filters.sort = e.target.value; render(); });

    window.addEventListener('resize', updateStickyOffset);
    onLanguageChange(render);
    if (typeof ResizeObserver === 'function' && $('stickyWrap')) {
        new ResizeObserver(updateStickyOffset).observe($('stickyWrap'));
    }
    render();
}
