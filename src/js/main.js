import '../css/style.css';

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow, ProgressBarStatus, UserAttentionType } from '@tauri-apps/api/window';
import { open as openDialog } from '@tauri-apps/plugin-dialog';

import { $, errorMessage, formatDuration, formatGb, formatNumber, formatPercent, toast } from './utils.js';
import { initLanguage, onLanguageChange, t, tn, getLanguage } from './i18n.js';
import {
    STORAGE_LAST_DIR, STORAGE_RECENT_DIRS, MAX_RECENT_DIRS, SUPPORTED_VIDEO_EXTENSIONS,
    readItem, writeItem, getRenameDefault, getScanExclusions,
} from './prefs.js';
import { initRouter, navigate, currentScreen } from './router.js';
import { appendLog, initLogListener, initLogPanel } from './logs.js';
import { renderLifetimeStats, recordLifetimeCompression } from './lifetime.js';
import { loadAppInfo, getAppInfo, reprobeHardware } from './hardware.js';
import { initScanCriteria, getSelectedFormats, getMinSizeValue, setFormatCounts } from './scanCriteria.js';
import { initProfilesUi, getSelectedProfile } from './profilesUi.js';
import { toBackendProfile, describeProfile } from './profiles.js';
import { initSettings } from './settings.js';
import { initCut } from './cut.js';
import { initUpdater } from './updater.js';
import { openDeleteDialog } from './deleteDialog.js';
import {
    initVideoTable, initVideoState, setVideos, setScanned, getVideos, getVideo, getSelectionSummary,
    render as renderTable, updateProgress,
} from './videoTable.js';

let activeCompressions = {}; // { [videoIndex]: { unlisten: Function, cancel: Function } }
let batchCancelled = false;  // Flag pour arrêter la compression par lots
let isBatchRunning = false;  // Indique si une compression par lots est en cours
let batchPanelVisible = false;
let batchHideTimer = null;

let isScanning = false;
let hasScanned = false;
let lastScan = null;         // { dir, minSize, formats, exclusions } du dernier scan réussi

const cancelledError = () => Object.assign(new Error(t('compress.cancelled')), { cancelled: true });

// =============================================
// Initialisation
// =============================================

async function init() {
    initLanguage();
    initRouter();
    initLogPanel();
    initScanCriteria({ onChange: updateDirtyHint });
    initProfilesUi();
    initSettings({ log: appendLog });
    window.addEventListener('prefs:changed', updateDirtyHint);
    initCut({ log: appendLog });
    initVideoTable({ onRowAction: handleRowAction, onSelection: refreshActionBar });
    renderLifetimeStats();
    renderRecentDirectories();
    updateGlobalStats();
    refreshLanguageDependentText();
    onLanguageChange(() => {
        refreshLanguageDependentText();
        renderRecentDirectories();
        updateGlobalStats();
        refreshActionBar();
        syncNativeMenuLanguage();
    });
    syncNativeMenuLanguage();

    // Les toasts se placent juste au-dessus de la barre d'actions (jamais sur ses boutons).
    if (typeof ResizeObserver === 'function') {
        const bar = $('actionBar');
        new ResizeObserver(() => {
            document.documentElement.style.setProperty('--bar-h', `${bar.offsetHeight}px`);
        }).observe(bar);
    }
    $('scanBtn').addEventListener('click', scanVideos);
    $('cancelScanBtn').addEventListener('click', cancelScan);
    $('browseDirectoryBtn').addEventListener('click', browseDirectory);
    $('scanDirectory').addEventListener('input', updateDirtyHint);
    $('scanDirectory').addEventListener('keydown', (e) => { if (e.key === 'Enter') scanVideos(); });
    $('recentSelect').addEventListener('change', onRecentSelected);
    $('batchCompressBtn').addEventListener('click', batchCompress);
    $('batchStopBtn').addEventListener('click', stopBatchCompress);
    $('batchDeleteOriginalsBtn').addEventListener('click', (e) => {
        const { selected, deletable } = getSelectionSummary();
        requestDelete(deletable, selected.length - deletable.length, e.currentTarget);
    });
    $('batchSummaryClose').addEventListener('click', () => { $('batchSummaryBanner').hidden = true; });
    $('aboutOpenChangelogBtn').addEventListener('click', () => navigate('changelog'));

    await initDragAndDrop();
    await initLogListener();
    await initScanProgressListener();
    await initMenuListener();
    await loadInitialInfo();
    initUpdater({
        log: appendLog,
        getInstalledVersion: () => getAppInfo()?.version ?? null,
        isCompressionRunning: anyCompressionActive,
    });
    console.log('[Init] Tous les listeners Tauri enregistrés');
}

function refreshLanguageDependentText() {
    if (!isScanning) $('scanText').textContent = t(hasScanned ? 'scan.scanAgain' : 'scan.scan');
    if (!$('browseDirectoryBtn').disabled) $('browseText').textContent = t('scan.browse');
    $('batchText').textContent = t(isBatchRunning ? 'batch.running' : 'batch.compressSelection');
    if (!batchPanelVisible) $('currentVideoText').textContent = t('batch.processing');
}

/** Le menu natif (Rust) est reconstruit dans la langue choisie. */
async function syncNativeMenuLanguage() {
    try {
        await invoke('set_menu_language', { language: getLanguage() });
    } catch (err) {
        console.warn('set_menu_language indisponible :', err);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}

async function loadInitialInfo() {
    try {
        const info = await loadAppInfo();
        const scanInput = $('scanDirectory');
        const savedLastDir = readItem(STORAGE_LAST_DIR);
        if (savedLastDir && savedLastDir.trim()) {
            scanInput.value = savedLastDir.trim();
        } else if (!scanInput.value && info.default_directory) {
            scanInput.value = info.default_directory;
        }
        if (info.is_rtx) {
            appendLog('SUCCESS', t('init.readyRtx', { version: info.version, gpu: info.gpu_name, encoder: info.hw_encoder }));
        } else {
            appendLog('INFO', t('init.readyHw', { version: info.version, encoder: info.hw_encoder, gpu: info.gpu_name ? ` (${info.gpu_name})` : '' }));
        }
    } catch (error) {
        console.error('Erreur get_app_info:', error);
        appendLog('ERROR', t('init.error', { error: errorMessage(error) }));
    }
    // Sans dossier mémorisé ni dossier par défaut, le champ reste vide (l'utilisateur le saisit).
}

// =============================================
// Barre des tâches Windows & notifications
// =============================================

async function setTaskbarProgress(percentOrNull, status = ProgressBarStatus.Normal) {
    try {
        const win = getCurrentWindow();
        if (percentOrNull === null || percentOrNull === undefined) {
            await win.setProgressBar({ status: ProgressBarStatus.None, progress: 0 });
        } else {
            const clamped = Math.max(0, Math.min(100, Math.round(percentOrNull)));
            await win.setProgressBar({ status, progress: clamped });
        }
    } catch {
        // Ignorer si la plateforme ou le contexte WebView ne supporte pas setProgressBar
    }
}

async function notifyBatchCompleted(summaryText) {
    try {
        await getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
    } catch {
        // Ignorer si non supporté
    }
    try {
        if ('Notification' in window) {
            if (Notification.permission === 'granted') {
                new Notification(t('batch.notifyTitle'), { body: summaryText });
            } else if (Notification.permission !== 'denied') {
                const perm = await Notification.requestPermission();
                if (perm === 'granted') new Notification(t('batch.notifyTitle'), { body: summaryText });
            }
        }
    } catch {
        // Ignorer si Notification API non disponible
    }
}

// =============================================
// Dossiers récents, glisser-déposer, menu natif
// =============================================

function getRecentDirectories() {
    try {
        const parsed = JSON.parse(readItem(STORAGE_RECENT_DIRS));
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item) => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim());
    } catch {
        return [];
    }
}

function saveRecentDirectory(dirPath) {
    if (!dirPath || typeof dirPath !== 'string') return;
    const cleanDir = dirPath.trim();
    if (!cleanDir) return;
    writeItem(STORAGE_LAST_DIR, cleanDir);
    const lowerTarget = cleanDir.toLowerCase();
    const deduplicated = [cleanDir, ...getRecentDirectories().filter((d) => d.toLowerCase() !== lowerTarget)].slice(0, MAX_RECENT_DIRS);
    writeItem(STORAGE_RECENT_DIRS, JSON.stringify(deduplicated));
    renderRecentDirectories();
}

function formatShortDirLabel(fullPath) {
    const parts = fullPath.replace(/[/\\]+$/, '').split(/[/\\]/).filter(Boolean);
    if (parts.length <= 2) return fullPath;
    return `…\\${parts.slice(-2).join('\\')}`;
}

function renderRecentDirectories() {
    const recentDirs = getRecentDirectories();
    const datalist = $('recentDirectoriesList');
    if (datalist) {
        datalist.innerHTML = '';
        recentDirs.forEach((dir) => {
            const opt = document.createElement('option');
            opt.value = dir;
            datalist.appendChild(opt);
        });
    }
    const select = $('recentSelect');
    if (!select) return;
    select.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = t('scan.recent');
    select.appendChild(placeholder);
    recentDirs.forEach((dir) => {
        const opt = document.createElement('option');
        opt.value = dir;
        opt.textContent = formatShortDirLabel(dir);
        opt.title = dir;
        select.appendChild(opt);
    });
    select.disabled = recentDirs.length === 0;
}

function onRecentSelected(e) {
    const dir = e.target.value;
    e.target.value = '';
    if (!dir) return;
    $('scanDirectory').value = dir;
    saveRecentDirectory(dir);
    scanVideos();
}

async function initDragAndDrop() {
    const dropZone = $('directoryDropZone');

    const handleDroppedPath = (rawPath) => {
        if (!rawPath || typeof rawPath !== 'string') return;
        let targetDir = rawPath.trim();
        if (!targetDir) return;
        // Si un fichier vidéo supporté est déposé, utiliser son dossier parent
        const lowerTarget = targetDir.toLowerCase();
        if (SUPPORTED_VIDEO_EXTENSIONS.some((ext) => lowerTarget.endsWith(ext))) {
            targetDir = targetDir.replace(/[/\\][^/\\]+$/, '');
        }
        if (!targetDir) return;
        navigate('compress', { focus: false });
        $('scanDirectory').value = targetDir;
        saveRecentDirectory(targetDir);
        appendLog('INFO', t('dnd.log', { path: targetDir }));
        scanVideos();
    };

    if (dropZone) {
        ['dragenter', 'dragover'].forEach((evtName) => {
            dropZone.addEventListener(evtName, (e) => {
                e.preventDefault();
                e.stopPropagation();
                dropZone.classList.add('drag-over');
            });
        });
        ['dragleave', 'drop'].forEach((evtName) => {
            dropZone.addEventListener(evtName, (e) => {
                e.preventDefault();
                e.stopPropagation();
                dropZone.classList.remove('drag-over');
            });
        });
        dropZone.addEventListener('drop', (e) => {
            const firstFile = e.dataTransfer?.files?.[0];
            if (firstFile && firstFile.path) handleDroppedPath(firstFile.path);
        });
    }

    try {
        await listen('tauri://drag-enter', () => dropZone?.classList.add('drag-over'));
        await listen('tauri://drag-over', () => dropZone?.classList.add('drag-over'));
        await listen('tauri://drag-leave', () => dropZone?.classList.remove('drag-over'));
        await listen('tauri://drag-drop', (event) => {
            dropZone?.classList.remove('drag-over');
            const paths = event.payload?.paths || (Array.isArray(event.payload) ? event.payload : []);
            if (currentScreen() === 'cut') {
                if (paths.length > 0) window.dispatchEvent(new CustomEvent('cut:drop', { detail: paths[0] }));
                return;
            }
            if (paths.length > 0) handleDroppedPath(paths[0]);
        });
    } catch (err) {
        console.warn('Listeners tauri://drag-* non disponibles:', err);
    }
}

async function initMenuListener() {
    try {
        await listen('menu://action', (event) => {
            const action = event.payload;
            if (action === 'about') {
                navigate('about');
            } else if (action === 'changelog') {
                navigate('changelog');
            } else if (action === 'probe_gpu') {
                navigate('settings', { focusSelector: '#h-hardware' });
                reprobeHardware(appendLog);
            }
        });
    } catch (err) {
        console.warn('Listener menu://action non disponible:', err);
    }
}

// =============================================
// Scan
// =============================================

async function initScanProgressListener() {
    try {
        await listen('scan://progress', (event) => {
            const data = event.payload;
            if (!data || !isScanning) return;
            const current = data.current ?? 0;
            const total = data.total ?? 0;
            const pct = total > 0 ? Math.round((current / total) * 100) : 0;
            const textEl = $('scanProgressText');
            textEl.textContent = t('scan.progress', { current, total });
            textEl.title = data.current_file || '';
            $('scanProgressBar').style.width = `${pct}%`;
            $('scanProgressBarWrap').setAttribute('aria-valuenow', String(pct));
        });
    } catch (err) {
        console.warn('Listener scan://progress non disponible:', err);
    }
}

async function cancelScan() {
    $('cancelScanBtn').disabled = true;
    $('scanProgressText').textContent = t('scan.stopping');
    try {
        await invoke('cancel_scan');
    } catch (err) {
        console.error('Erreur cancel_scan:', err);
    }
}

function updateDirtyHint() {
    const hint = $('dirtyHint');
    if (!hint) return;
    const dirty = Boolean(lastScan) && !isScanning && (
        $('scanDirectory').value.trim() !== lastScan.dir
        || getMinSizeValue() !== lastScan.minSize
        || getSelectedFormats().join(',') !== lastScan.formats.join(',')
        || JSON.stringify(getScanExclusions()) !== JSON.stringify(lastScan.exclusions)
    );
    hint.classList.toggle('on', dirty);
}

function setScanningUi(scanning) {
    isScanning = scanning;
    const scanBtn = $('scanBtn');
    const cancelBtn = $('cancelScanBtn');
    const focusWasOnScan = document.activeElement === scanBtn;
    const focusWasOnCancel = document.activeElement === cancelBtn;
    scanBtn.hidden = scanning;
    cancelBtn.hidden = !scanning;
    cancelBtn.disabled = false;
    $('scanProgressContainer').hidden = !scanning;
    if (scanning) {
        $('scanProgressText').textContent = t('scan.progress', { current: 0, total: 0 });
        $('scanProgressText').title = '';
        $('scanProgressBar').style.width = '0%';
        $('scanProgressBarWrap').setAttribute('aria-valuenow', '0');
        $('dirtyHint').classList.remove('on');
        if (focusWasOnScan) cancelBtn.focus();
    } else if (focusWasOnCancel) {
        scanBtn.focus();
    }
}

function countByExtension(videos) {
    const counts = {};
    SUPPORTED_VIDEO_EXTENSIONS.forEach((ext) => { counts[ext] = 0; });
    videos.forEach((v) => { counts[v.extension] = (counts[v.extension] || 0) + 1; });
    return counts;
}

function anyCompressionActive() {
    return isBatchRunning || Object.keys(activeCompressions).length > 0;
}

async function scanVideos() {
    if (isScanning) return;
    const directory = $('scanDirectory').value.trim();
    if (!directory) {
        toast(t('scan.errNoDir'), { error: true });
        $('scanDirectory').focus();
        return;
    }
    const formats = getSelectedFormats();
    if (formats.length === 0) {
        toast(t('scan.errNoFormat'), { error: true });
        return;
    }
    if (anyCompressionActive()) {
        toast(t('scan.errBusy'), { error: true });
        return;
    }

    const minSize = getMinSizeValue();
    const exclusions = getScanExclusions();
    setScanningUi(true);

    try {
        const data = await invoke('scan_videos', {
            directory,
            minSizeGb: parseFloat(minSize),
            extensions: formats,
            excludedDirectories: exclusions,
        });

        const videos = (data.videos || []).map(initVideoState);
        hasScanned = true;
        setScanned(true);
        $('batchSummaryBanner').hidden = true;

        const scannedDir = data.scanned_directory || directory;
        $('scanDirectory').value = scannedDir;
        saveRecentDirectory(scannedDir);

        lastScan = { dir: scannedDir, minSize, formats, exclusions };
        setFormatCounts(countByExtension(videos), formats);
        setVideos(videos);
        updateGlobalStats();
        $('scanText').textContent = t('scan.scanAgain');
    } catch (error) {
        console.error('Erreur scan_videos:', error);
        const msg = errorMessage(error);
        appendLog('ERROR', `[SCAN] ${msg}`);
        toast(t('scan.error', { error: msg }), { error: true });
    } finally {
        setScanningUi(false);
        updateDirtyHint();
    }
}

async function browseDirectory() {
    const btn = $('browseDirectoryBtn');
    const text = $('browseText');
    btn.disabled = true;
    text.textContent = t('scan.waiting');
    try {
        // Appel via la commande Tauri browse_directory (ou repli sur plugin-dialog)
        const data = await invoke('browse_directory');
        if (data && data.status === 'ok' && data.path) {
            $('scanDirectory').value = data.path;
            saveRecentDirectory(data.path);
        }
    } catch {
        try {
            const selected = await openDialog({ directory: true, multiple: false, title: t('scan.pickTitle') });
            if (selected && typeof selected === 'string') {
                $('scanDirectory').value = selected;
                saveRecentDirectory(selected);
            }
        } catch (dialogErr) {
            console.error('Erreur browse-directory:', dialogErr);
        }
    } finally {
        btn.disabled = false;
        text.textContent = t('scan.browse');
        updateDirtyHint();
    }
}

// =============================================
// Zone sticky n°2 (résultats) et barre d'actions
// =============================================

function updateGlobalStats() {
    const none = $('statsNone');
    const wraps = ['statCountWrap', 'statSizeWrap', 'statSaveWrap'].map($);
    none.hidden = hasScanned;
    wraps.forEach((el) => { el.hidden = !hasScanned; });
    if (!hasScanned) return;

    const videos = getVideos();
    const count = videos.length;
    const totalSizeGb = videos.reduce((sum, v) => sum + (v.size_gb || 0), 0);
    let compressedCount = 0;
    let realSavedGb = 0;
    let remainingPotentialGb = 0;
    videos.forEach((v) => {
        const origGb = v.size_gb || 0;
        if (v.is_already_compressed && v.compressed_size_gb != null) {
            compressedCount++;
            realSavedGb += Math.max(0, origGb - v.compressed_size_gb);
        } else {
            remainingPotentialGb += origGb * 0.5;
        }
    });

    $('videoCount').textContent = String(count);
    $('videoCountLabel').textContent = tn('stats.found', count);
    $('totalSize').textContent = formatGb(totalSizeGb);
    if (compressedCount > 0) {
        $('potentialSaving').textContent = formatGb(realSavedGb);
        $('potentialSavingLabel').textContent = remainingPotentialGb > 0
            ? t('stats.savingReal', { done: compressedCount, total: count, remaining: formatGb(remainingPotentialGb) })
            : t('stats.savingRealDone', { done: compressedCount, total: count });
    } else {
        $('potentialSaving').textContent = `~${formatGb(totalSizeGb * 0.5)}`;
        $('potentialSavingLabel').textContent = t('stats.savingPotential');
    }
}

function refreshActionBar() {
    const bar = $('actionBar');
    if (!bar) return;
    const { selected, compressible, deletable, compressibleGb } = getSelectionSummary();
    bar.hidden = selected.length === 0 && !batchPanelVisible;
    $('selCount').textContent = String(selected.length);
    $('selSize').textContent = compressible.length > 0 ? t('bar.estGain', { size: formatGb(compressibleGb / 2) }) : '';
    $('nCompress').textContent = `(${compressible.length})`;
    $('nDelete').textContent = `(${deletable.length})`;
    $('batchCompressBtn').disabled = compressible.length === 0 || isBatchRunning;
    $('batchDeleteOriginalsBtn').disabled = deletable.length === 0;
}

// =============================================
// Actions par ligne
// =============================================

function handleRowAction(action, index, button) {
    const video = getVideo(index);
    if (!video) return;
    switch (action) {
        case 'play': playVideo(video.path, t('act.type.original')); break;
        case 'playc': playVideo(video.compressed_path, t('act.type.compressed')); break;
        case 'dir': openFolder(video.path); break;
        case 'compress': compressSingle(index); break;
        case 'stop': stopCompression(index); break;
        case 'del': requestDelete([index], 0, button); break;
        default:
    }
}

async function openFolder(filePath) {
    try {
        await invoke('open_folder', { filePath });
    } catch (error) {
        console.error('Erreur open_folder:', error);
        toast(t('act.openFolderError', { error: errorMessage(error) }), { error: true });
    }
}

async function playVideo(filePath, type) {
    if (!filePath) return;
    try {
        await invoke('play_video', { filePath });
    } catch (error) {
        console.error('Erreur play_video:', error);
        toast(t('act.playError', { type, error: errorMessage(error) }), { error: true });
    }
}

// =============================================
// Compression (unitaire et par lot)
// =============================================

/**
 * Lance une compression et suit ses événements `compression://event`.
 * Le profil est passé par l'appelant (figé pour tout un lot).
 */
function runCompression(index, profile, onProgress = null) {
    return new Promise(async (resolve, reject) => {
        const video = getVideo(index);
        const ui = video.ui;

        if (video.is_cloud_only) {
            appendLog('INFO', t('compress.cloudLog', { name: video.name, path: video.path }));
        }

        if (ui.status !== 'progress') ui.prevStatus = ui.status;
        ui.status = 'progress';
        ui.progress = 0;
        ui.speed = null;
        ui.eta = null;
        ui.error = '';
        renderTable();

        let settled = false;
        let unlistenFn = null;

        const cleanup = () => {
            if (unlistenFn) {
                unlistenFn();
                unlistenFn = null;
            }
            delete activeCompressions[index];
        };
        const restoreStatus = () => {
            ui.status = ui.prevStatus;
            ui.progress = 0;
            renderTable();
        };

        try {
            unlistenFn = await listen('compression://event', (event) => {
                const data = event.payload;
                if (settled || !data || data.video_index !== index) return;

                if (data.status === 'started') {
                    ui.progress = 0;
                    updateProgress(index);
                } else if (data.status === 'progress') {
                    ui.progress = data.progress ?? 0;
                    ui.speed = data.speed != null && data.speed > 0 ? Number(data.speed) : ui.speed;
                    ui.eta = data.eta_seconds ?? null;
                    updateProgress(index);
                    if (!isBatchRunning) setTaskbarProgress(ui.progress);
                    if (typeof onProgress === 'function') onProgress(data);
                } else if (data.status === 'completed') {
                    if (settled) return;
                    settled = true;
                    cleanup();

                    video.is_already_compressed = true;
                    video.compressed_path = data.output_path;
                    video.compressed_size_gb = data.compressed_size_gb;
                    video.reduction_percent = data.reduction_percent;
                    ui.status = 'done';
                    ui.selected = false;
                    ui.progress = 100;
                    recordLifetimeCompression(data.original_size_gb ?? video.size_gb ?? 0, data.compressed_size_gb ?? 0);
                    if (!isBatchRunning) setTaskbarProgress(null);
                    renderTable();
                    resolve(data);
                } else if (data.status === 'skipped_no_gain') {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    ui.status = 'skipped';
                    ui.selected = false;
                    if (!isBatchRunning) setTaskbarProgress(null);
                    renderTable();
                    resolve(data);
                } else if (data.status === 'cancelled') {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    if (!isBatchRunning) setTaskbarProgress(null);
                    restoreStatus();
                    reject(cancelledError());
                } else if (data.status === 'error') {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    if (!isBatchRunning) setTaskbarProgress(null);
                    ui.status = 'error';
                    ui.error = data.message || t('compress.ffmpegError');
                    renderTable();
                    reject(new Error(ui.error));
                }
            });

            activeCompressions[index] = {
                unlisten: unlistenFn,
                cancel: () => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    if (!isBatchRunning) setTaskbarProgress(null);
                    restoreStatus();
                    reject(cancelledError());
                },
            };

            await invoke('start_compression', {
                videoIndex: index,
                inputPath: video.path,
                profile,
            });
        } catch (err) {
            if (!settled) {
                settled = true;
                cleanup();
                if (!isBatchRunning) setTaskbarProgress(null);
                const msg = errorMessage(err);
                ui.status = 'error';
                ui.error = msg;
                renderTable();
                reject(new Error(msg));
            }
        }
    });
}

async function compressSingle(index) {
    const video = getVideo(index);
    if (!video || video.ui.status === 'progress') return;
    const profile = toBackendProfile(getSelectedProfile());

    if (!isBatchRunning) await setTaskbarProgress(0);
    try {
        const data = await runCompression(index, profile);
        if (data && data.status === 'skipped_no_gain') {
            toast(t('compress.skipped', { name: video.name }));
        } else {
            toast(t('compress.done', { name: video.name, pct: Math.round(data?.reduction_percent ?? 0) }));
        }
        updateGlobalStats();
    } catch (error) {
        if (!error.cancelled) {
            toast(t('compress.fail', { name: video.name, error: error.message }), { error: true });
        }
    } finally {
        if (!isBatchRunning) await setTaskbarProgress(null);
        refreshActionBar();
    }
}

/**
 * Demande l'arrêt d'une compression au backend.
 * @returns {Promise<boolean>} true si l'arrêt est confirmé ; false si le backend répond
 * {status:"error"} (ex. phase ffprobe) ou échoue : la ligne reste « en cours » et on attend
 * l'événement cancelled / completed / error de compression://event.
 */
async function requestStop(index) {
    try {
        const res = await invoke('stop_compression', { videoIndex: index });
        if (res && res.status === 'error') {
            const msg = res.message || t('stop.cannot');
            appendLog('WARNING', t('stop.log', { index, message: msg }));
            toast(t('stop.toast', { message: msg }), { error: true });
            return false;
        }
        return true;
    } catch (error) {
        console.error('Erreur lors de l\'arrêt:', error);
        toast(t('stop.error', { error: errorMessage(error) }), { error: true });
        return false;
    }
}

async function stopCompression(index) {
    if (!activeCompressions[index]) {
        toast(t('stop.none'), { error: true });
        return;
    }
    if (await requestStop(index)) activeCompressions[index]?.cancel();
}

function showBatchPanel(visible) {
    clearTimeout(batchHideTimer);
    batchPanelVisible = visible;
    const panel = $('batchProgress');
    if (!visible && panel.contains(document.activeElement)) $('batchCompressBtn').focus();
    panel.hidden = !visible;
    refreshActionBar();
}

async function batchCompress() {
    if (isBatchRunning) return;
    const { compressible } = getSelectionSummary();
    const indices = compressible.filter((i) => getVideo(i).ui.status !== 'progress');
    if (indices.length === 0) {
        toast(t('batch.selectOne'), { error: true });
        return;
    }

    // Le profil est figé au lancement : le même pour tout le lot, même si le sélecteur change ensuite.
    const profile = Object.freeze(toBackendProfile(getSelectedProfile()));
    appendLog('INFO', t('batch.profileLog', { profile: describeProfile(profile) }));

    const progressBar = $('batchProgressBar');
    const progressWrap = $('batchProgressBarWrap');
    const currentVideoText = $('currentVideoText');
    const progressText = $('progressText');
    const batchEtaText = $('batchEtaText');
    const summaryBanner = $('batchSummaryBanner');
    const setBar = (pct) => {
        progressBar.style.width = `${pct.toFixed(1)}%`;
        progressWrap.setAttribute('aria-valuenow', String(Math.round(pct)));
    };

    $('batchText').textContent = t('batch.running');
    summaryBanner.hidden = true;
    batchEtaText.textContent = '';
    setBar(0);
    progressWrap.classList.remove('warn');

    const total = indices.length;
    let completed = 0;
    let successCount = 0;
    let totalBeforeGb = 0;
    let totalAfterGb = 0;
    let lastKnownSpeedX = null;
    const batchStartTime = Date.now();

    batchCancelled = false;
    isBatchRunning = true;
    $('batchStopBtn').hidden = false;
    showBatchPanel(true);
    await setTaskbarProgress(0);

    for (let pos = 0; pos < indices.length; pos++) {
        const index = indices[pos];
        if (batchCancelled) {
            currentVideoText.textContent = t('batch.userStopped');
            progressWrap.classList.add('warn');
            break;
        }
        const video = getVideo(index);
        if (video.ui.status === 'progress') { // déjà lancée individuellement entre-temps
            completed++;
            continue;
        }
        currentVideoText.textContent = t('batch.compressing', { name: video.name });
        progressText.textContent = `${completed} / ${total}`;

        const queuedDurationS = indices.slice(pos + 1).reduce((acc, idx) => acc + (getVideo(idx)?.duration || 0), 0);

        const handleBatchProgress = (data) => {
            if (data.speed != null && data.speed > 0) lastKnownSpeedX = data.speed;
            const currentEtaS = data.eta_seconds ?? null;
            let totalBatchEtaS = currentEtaS;
            if (lastKnownSpeedX && lastKnownSpeedX > 0.05 && queuedDurationS > 0) {
                totalBatchEtaS = (currentEtaS ?? 0) + Math.round(queuedDurationS / lastKnownSpeedX);
            }
            if (totalBatchEtaS != null) {
                const etaFormatted = formatDuration(totalBatchEtaS);
                batchEtaText.textContent = t('batch.etaLeft', { eta: etaFormatted });
                progressText.textContent = `${completed} / ${total}`;
            }
            const videoRatio = Math.min(1, Math.max(0, (data.progress ?? 0) / 100));
            const overallPct = ((completed + videoRatio) / total) * 100;
            setBar(overallPct);
            setTaskbarProgress(overallPct);
        };

        try {
            const result = await runCompression(index, profile, handleBatchProgress);
            completed++;
            if (result && result.status !== 'skipped_no_gain' && result.output_path) {
                successCount++;
                totalBeforeGb += result.original_size_gb ?? video.size_gb ?? 0;
                totalAfterGb += result.compressed_size_gb ?? 0;
                updateGlobalStats();
            }
        } catch (error) {
            console.error(`Erreur lors de la compression de ${video.name}:`, error);
            if (error.cancelled) break;
            completed++;
        }

        const overallProgress = (completed / total) * 100;
        setBar(overallProgress);
        progressText.textContent = `${completed} / ${total}`;
        setTaskbarProgress(overallProgress);
    }

    isBatchRunning = false;
    await setTaskbarProgress(null);
    batchEtaText.textContent = '';

    const batchElapsedS = Math.max(1, Math.round((Date.now() - batchStartTime) / 1000));
    const savedGb = Math.max(0, totalBeforeGb - totalAfterGb);
    const savedPercent = formatNumber(totalBeforeGb > 0 ? (savedGb / totalBeforeGb) * 100 : 0, 1);

    currentVideoText.textContent = batchCancelled
        ? t('batch.stoppedByUser')
        : t('batch.allDone');
    $('batchText').textContent = t('batch.compressSelection');
    $('batchStopBtn').hidden = true;

    const prefix = t(batchCancelled ? 'batch.prefixStopped' : 'batch.prefixDone');
    const summaryMsg = t('batch.summary', {
        prefix,
        ok: successCount,
        total,
        before: formatGb(totalBeforeGb),
        after: formatGb(totalAfterGb),
        saved: formatGb(savedGb),
        pct: savedPercent,
        duration: formatDuration(batchElapsedS),
    });
    $('batchSummaryText').textContent = summaryMsg;
    summaryBanner.className = `alert ${batchCancelled ? 'warn' : 'ok'} batch-summary`;
    summaryBanner.hidden = false;
    appendLog(batchCancelled ? 'WARNING' : 'SUCCESS', `[Batch] ${summaryMsg}`);

    if (!batchCancelled) notifyBatchCompleted(summaryMsg);

    updateGlobalStats();
    refreshActionBar();

    clearTimeout(batchHideTimer);
    batchHideTimer = setTimeout(() => {
        if (isBatchRunning) return;
        showBatchPanel(false);
        setBar(0);
        progressWrap.classList.remove('warn');
    }, 5000);
}

async function stopBatchCompress() {
    batchCancelled = true;
    $('currentVideoText').textContent = t('batch.stopping');
    let allStopped = true;
    for (const key of Object.keys(activeCompressions)) {
        const index = parseInt(key, 10);
        if (await requestStop(index)) activeCompressions[index]?.cancel();
        else allStopped = false;
    }
    if (!allStopped && isBatchRunning) {
        // Le lot ne démarrera plus de vidéo ; la vidéo en cours se termine d'elle-même.
        $('currentVideoText').textContent = t('batch.stopRequested');
    }
}

// =============================================
// Suppression des originaux (corbeille) — toujours via le popup de confirmation
// =============================================

function markDeleted(video, renamedTo) {
    video.ui.status = 'deleted';
    video.ui.selected = false;
    if (renamedTo) video.compressed_path = renamedTo;
}

async function executeDelete(videos, rename) {
    const errors = [];
    let successCount = 0;

    if (videos.length === 1) {
        const video = videos[0];
        try {
            const res = await invoke('delete_file', { filePath: video.path, renameCompressed: rename });
            markDeleted(video, res?.renamed_to || null);
            successCount = 1;
        } catch (error) {
            errors.push({ name: video.name, path: video.path, message: errorMessage(error) });
        }
    } else {
        try {
            const data = await invoke('delete_batch', {
                filePaths: videos.map((v) => v.path),
                renameCompressed: rename,
            });
            const results = data?.results || [];
            const handled = new Set();
            for (const result of results) {
                const video = videos.find((v) => v.path === result.path);
                if (!video) continue;
                handled.add(video.path);
                if (result.status === 'success') {
                    markDeleted(video, result.renamed_to || null);
                    successCount++;
                } else {
                    errors.push({ name: video.name, path: video.path, message: result.message || t('delete.failed') });
                }
            }
            videos.filter((v) => !handled.has(v.path)).forEach((v) => {
                errors.push({ name: v.name, path: v.path, message: t('delete.noResult') });
            });
        } catch (error) {
            videos.forEach((v) => errors.push({ name: v.name, path: v.path, message: errorMessage(error) }));
        }
    }

    errors.forEach((e) => appendLog('ERROR', t('delete.logError', { path: e.path, message: e.message })));
    if (successCount > 0) appendLog('SUCCESS', t('delete.logOk', { n: successCount }));
    renderTable();
    updateGlobalStats();
    return { successCount, errors };
}

async function requestDelete(indices, skipped = 0, trigger = null) {
    // Seules les vidéos déjà compressées (statut « done ») peuvent voir leur original supprimé.
    const videos = indices.map(getVideo).filter((v) => v && v.ui.status === 'done' && v.path);
    if (videos.length === 0) {
        toast(t('delete.none'), { error: true });
        return;
    }
    const { confirmed, result } = await openDeleteDialog({
        items: videos.map((v) => ({ name: v.name, path: v.path, size_gb: v.size_gb })),
        skipped,
        rename: getRenameDefault(),
        execute: (rename) => executeDelete(videos, rename),
    });

    if (confirmed && result?.successCount > 0) {
        toast(t('delete.toast', { n: result.successCount }));
    }
    // Le tableau a été reconstruit : le focus retourne au tableau.
    if (confirmed) $('tableWrap')?.focus({ preventScroll: true });
    else if (trigger?.isConnected) trigger.focus();
}
