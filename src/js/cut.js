// Écran « Couper une vidéo » : sélection début/fin sur une timeline, découpe sans ré-encodage (`-c copy`).
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';

import { $, errorMessage, formatNumber, formatPercent, toast } from './utils.js';
import { t, onLanguageChange } from './i18n.js';
import { SUPPORTED_VIDEO_EXTENSIONS } from './prefs.js';
import { currentScreen } from './router.js';
import {
    MIN_KEPT_SECONDS, clamp, estimateSize, formatTime, keyboardStep, parseTime, withEnd, withStart,
} from './cutMath.js';

const SNAP_DELAY_MS = 300;

const s = {
    info: null,       // CutVideoInfo renvoyé par probe_cut_video
    start: 0,
    end: 0,
    head: 0,
    outDir: null,     // dossier de sortie choisi (null = dossier de la source)
    outPath: '',
    busy: false,
    previewing: false,
    scrubbing: false,
    frameMode: false,
    hasPreview: false,
    realStart: null,
    result: null,
};

let log = () => {};
let snapTimer = null;
let snapSeq = 0;

const fps = () => s.info?.fps || 25;
const duration = () => s.info?.duration || 0;

function formatSize(bytes) {
    const gb = bytes / 1_073_741_824;
    return gb >= 1 ? `${formatNumber(gb)} GB` : `${formatNumber(bytes / 1_048_576, 1)} MB`;
}

// =============================================
// Rendu
// =============================================

const pct = (time) => `${duration() > 0 ? (clamp(time, 0, duration()) / duration()) * 100 : 0}%`;

function renderAxis() {
    const axis = $('cutAxis');
    axis.replaceChildren(...[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const span = document.createElement('span');
        span.textContent = formatTime(duration() * f);
        return span;
    }));
}

function renderMeta() {
    const { info } = s;
    if (!info) return;
    const parts = [t('cut.metaDuration', { duration: formatTime(info.duration) })];
    if (info.width && info.height) parts.push(`${info.width}×${info.height}`);
    if (info.fps) parts.push(`${formatNumber(info.fps, info.fps % 1 ? 2 : 0)} fps`);
    const codecs = [info.video_codec, info.audio_codec].filter(Boolean).map((c) => c.toUpperCase());
    if (codecs.length) parts.push(codecs.join(' + '));
    parts.push(formatSize(info.size_bytes));
    $('cutMeta').textContent = parts.join(' · ');
}

function render() {
    if (!s.info) return;
    const total = duration();
    $('cutL').style.cssText = `left:0;width:${pct(s.start)}`;
    $('cutKeep').style.cssText = `left:${pct(s.start)};width:${pct(s.end - s.start)}`;
    $('cutR').style.cssText = `left:${pct(s.end)};right:0`;
    $('cutHStart').style.left = pct(s.start);
    $('cutHEnd').style.left = pct(s.end);
    $('cutHead').style.left = pct(s.head);

    const track = $('cutTrack');
    track.setAttribute('aria-valuemax', String(Math.round(total)));
    track.setAttribute('aria-valuenow', String(Math.round(s.head)));
    track.setAttribute('aria-valuetext', formatTime(s.head, true));
    [['cutHStart', s.start], ['cutHEnd', s.end]].forEach(([id, value]) => {
        const el = $(id);
        el.setAttribute('aria-valuemax', String(Math.round(total)));
        el.setAttribute('aria-valuenow', String(Math.round(value)));
        el.setAttribute('aria-valuetext', formatTime(value, true));
    });
    $('cutLblStart').textContent = formatTime(s.start);
    $('cutLblEnd').textContent = formatTime(s.end);

    const startInput = $('cutInStart');
    const endInput = $('cutInEnd');
    if (!startInput.dataset.dirty) startInput.value = formatTime(s.start, true);
    if (!endInput.dataset.dirty) endInput.value = formatTime(s.end, true);

    $('cutTc').textContent = formatTime(s.head, true);
    $('cutBadge').hidden = s.head >= s.start && s.head <= s.end;

    const kept = s.end - s.start;
    $('cutSumDur').textContent = formatTime(kept);
    $('cutSumRemoved').textContent = formatTime(total - kept);
    $('cutSumSize').textContent = `≈ ${formatSize(estimateSize(s.info.size_bytes, total, kept))}`;
    $('cutRealStart').textContent = s.realStart !== null && s.start - s.realStart > 0.05
        ? t('cut.realStart', { time: formatTime(s.realStart, true) })
        : '';

    $('cutOutPath').textContent = s.outPath;
    $('cutRun').disabled = s.busy || kept < MIN_KEPT_SECONDS;
}

function setBusyUi(busy) {
    s.busy = busy;
    $('cutIdle').hidden = busy || !!s.result;
    $('cutBusy').hidden = !busy;
    $('cutDone').hidden = !s.result;
    document.querySelectorAll('#cutWork input[type=text]:not([readonly]), #cutWork .cut-controls button, #cutWork .cut-bound-acts button, #cutChangeBtn, #cutOutDirBtn')
        .forEach((el) => { el.disabled = busy; });
    updatePlaybackButtons();
    render();
}

function showProgress(progress, speed) {
    const value = clamp(Number(progress) || 0, 0, 100);
    $('cutProgress').setAttribute('aria-valuenow', String(Math.round(value)));
    $('cutProgressBar').style.width = `${value}%`;
    $('cutProgressBar').textContent = formatPercent(value);
    $('cutSpeed').textContent = speed ? `${formatNumber(speed, 1)}×` : '';
}

// =============================================
// Position / lecteur
// =============================================

// Un seul seek à la fois : pendant un glissement, seule la dernière position demandée est rejouée (effet « scrubbing » à la VLC).
let seekPending = null;
let frameBusy = false;
let framePending = null;

// Formats que <video> ne décode pas (ex. HEVC sans extension Windows) : image fixe extraite par ffmpeg.
async function requestFrame(time) {
    if (frameBusy) {
        framePending = time;
        return;
    }
    frameBusy = true;
    const path = s.info?.path;
    try {
        const uri = await invoke('extract_preview_frame', { filePath: path, time });
        if (s.frameMode && s.info?.path === path) $('cutFrame').src = uri;
    } catch {
        // image indisponible : on garde la précédente
    } finally {
        frameBusy = false;
        if (framePending !== null) {
            const next = framePending;
            framePending = null;
            if (s.frameMode) requestFrame(next);
        }
    }
}

function setFrameMode(on) {
    s.frameMode = on;
    $('cutVideo').hidden = on;
    $('cutFrame').hidden = !on;
    $('cutFrameNote').hidden = !on;
    if (on) {
        s.hasPreview = false;
        $('cutNoPreview').hidden = true;
        $('cutVideo').pause();
        requestFrame(s.head);
    } else {
        framePending = null;
        $('cutFrame').removeAttribute('src');
    }
    updatePlaybackButtons();
}

function updatePlaybackButtons() {
    const off = s.busy || s.frameMode;
    $('cutPlay').disabled = off;
    $('cutPreviewBtn').disabled = off;
}

function requestSeek(time) {
    if (s.frameMode) {
        requestFrame(time);
        return;
    }
    if (!s.hasPreview) return;
    const video = $('cutVideo');
    if (video.seeking) {
        seekPending = time;
    } else if (Math.abs(video.currentTime - time) > 0.001) {
        video.currentTime = time;
    }
}

function setHead(time, { seek = true } = {}) {
    s.head = clamp(time, 0, duration());
    if (seek) requestSeek(s.head);
    render();
}

function setStart(time) {
    s.start = withStart(time, s.end);
    s.realStart = null;
    scheduleSnap();
    render();
}

function setEnd(time) {
    s.end = withEnd(time, s.start, duration());
    render();
}

function scheduleSnap() {
    clearTimeout(snapTimer);
    if (!s.info || s.start <= 0) return;
    const seq = ++snapSeq;
    const { path } = s.info;
    const target = s.start;
    snapTimer = setTimeout(async () => {
        try {
            const key = await invoke('snap_to_keyframe', { filePath: path, time: target });
            if (seq === snapSeq && s.info?.path === path) {
                s.realStart = key;
                render();
            }
        } catch {
            // information indicative : l'erreur n'empêche pas la découpe
        }
    }, SNAP_DELAY_MS);
}

function togglePlay() {
    if (!s.hasPreview) return;
    const video = $('cutVideo');
    if (video.paused) video.play().catch(() => {});
    else video.pause();
}

function previewCut() {
    if (!s.hasPreview) return;
    s.previewing = true;
    const video = $('cutVideo');
    video.currentTime = Math.max(0, s.end - 5 > s.start ? s.end - 5 : s.start);
    video.play().catch(() => {});
}

function bindVideo() {
    const video = $('cutVideo');
    video.addEventListener('loadedmetadata', () => {
        if (s.frameMode) return;
        if (!video.videoWidth) {
            setFrameMode(true);
            return;
        }
        s.hasPreview = true;
        $('cutNoPreview').hidden = true;
        video.currentTime = s.head;
    });
    video.addEventListener('error', () => {
        if (!s.info || s.frameMode) return;
        setFrameMode(true);
    });
    video.addEventListener('seeked', () => {
        if (seekPending === null) return;
        const time = seekPending;
        seekPending = null;
        video.currentTime = time;
    });
    video.addEventListener('timeupdate', () => {
        if (!s.hasPreview || s.scrubbing || seekPending !== null) return;
        if (s.previewing && video.currentTime >= s.end) {
            video.pause();
            s.previewing = false;
        }
        s.head = video.currentTime;
        render();
    });
    video.addEventListener('play', () => { $('cutPlayText').textContent = t('cut.pause'); });
    video.addEventListener('pause', () => {
        s.previewing = false;
        $('cutPlayText').textContent = t('cut.play');
    });
}

// =============================================
// Timeline (souris + clavier)
// =============================================

function timeFromPointer(event) {
    const rect = $('cutTrack').getBoundingClientRect();
    return clamp(((event.clientX - rect.left) / rect.width) * duration(), 0, duration());
}

// Glisser = déplacer + afficher en direct l'image correspondante ; la lecture reprend au relâchement si elle était active.
function bindDrag(el, apply, { immediate = false } = {}) {
    el.addEventListener('pointerdown', (event) => {
        if (s.busy || !s.info) return;
        event.stopPropagation();
        event.preventDefault();
        el.setPointerCapture(event.pointerId);
        el.focus();
        const video = $('cutVideo');
        const wasPlaying = s.hasPreview && !video.paused;
        if (wasPlaying) video.pause();
        s.scrubbing = true;
        $('cutTrack').classList.add('is-scrubbing');
        const move = (e) => apply(timeFromPointer(e));
        const up = () => {
            el.removeEventListener('pointermove', move);
            el.removeEventListener('pointerup', up);
            el.removeEventListener('pointercancel', up);
            s.scrubbing = false;
            $('cutTrack').classList.remove('is-scrubbing');
            requestSeek(s.head);
            if (wasPlaying) video.play().catch(() => {});
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
        if (immediate) move(event);
    });
}

function bindKeys(el, get, set) {
    el.addEventListener('keydown', (event) => {
        if (s.busy) return;
        const step = keyboardStep(event, fps());
        if (event.key === 'ArrowLeft') set(get() - step);
        else if (event.key === 'ArrowRight') set(get() + step);
        else if (event.key === 'Home') set(0);
        else if (event.key === 'End') set(duration());
        else return;
        event.preventDefault();
    });
}

function bindTimeInput(id, apply) {
    const input = $(id);
    const commit = () => {
        delete input.dataset.dirty;
        const value = parseTime(input.value);
        if (value === null) toast(t('cut.invalidTime'), { error: true });
        else apply(value);
        render();
    };
    input.addEventListener('input', () => { input.dataset.dirty = '1'; });
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    input.addEventListener('blur', () => { delete input.dataset.dirty; render(); });
}

// =============================================
// Chargement d'une vidéo
// =============================================

async function pickVideo() {
    const picked = await openDialog({
        multiple: false,
        title: t('cut.open'),
        filters: [{ name: 'Video', extensions: SUPPORTED_VIDEO_EXTENSIONS.map((e) => e.slice(1)) }],
    });
    if (typeof picked === 'string') await loadVideo(picked);
}

const LOAD_TIMEOUT_MS = 6000;

// HEVC n'est lisible dans WebView2 que si l'extension vidéo HEVC de Windows est installée.
function cannotDecode(info) {
    return info.video_codec === 'hevc'
        && !document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"');
}

// Un fichier qui ne devient jamais lisible (ni erreur ni image) bascule sur l'aperçu par images.
function watchVideoLoading(path) {
    setTimeout(() => {
        if (s.info?.path === path && !s.frameMode && !s.hasPreview) setFrameMode(true);
    }, LOAD_TIMEOUT_MS);
}

async function loadVideo(path) {
    if (s.busy) return;
    try {
        const info = await invoke('probe_cut_video', { filePath: path });
        Object.assign(s, {
            info, start: 0, end: info.duration, head: 0, outDir: null, outPath: info.default_output,
            previewing: false, hasPreview: false, realStart: null, result: null,
        });
        $('cutEmpty').hidden = true;
        $('cutWork').hidden = false;
        $('cutSrc').value = info.path;
        $('cutNoPreview').hidden = true;
        $('cutTrash').checked = false;
        const video = $('cutVideo');
        video.pause();
        seekPending = null;
        setFrameMode(false);
        if (cannotDecode(info)) {
            video.removeAttribute('src');
            video.load();
            setFrameMode(true);
        } else {
            video.src = convertFileSrc(info.path);
            watchVideoLoading(info.path);
        }
        renderMeta();
        renderAxis();
        setBusyUi(false);
        log('INFO', `[CUT] Vidéo chargée : ${info.path}`);
    } catch (err) {
        toast(errorMessage(err), { error: true });
    }
}

async function chooseOutputDir() {
    try {
        const res = await invoke('browse_directory');
        if (res?.status !== 'ok' || !res.path) return;
        s.outDir = res.path;
        s.outPath = await invoke('suggest_cut_output', { filePath: s.info.path, outputDir: res.path });
        render();
    } catch (err) {
        toast(errorMessage(err), { error: true });
    }
}

// =============================================
// Découpe
// =============================================

async function runCut() {
    if (!s.info || s.busy) return;
    const trashAfter = $('cutTrash').checked;
    const sourcePath = s.info.path;
    $('cutVideo').pause();
    s.result = null;
    showProgress(0);
    setBusyUi(true);
    $('cutCancel').focus();
    try {
        const res = await invoke('start_cut', {
            filePath: sourcePath, start: s.start, end: s.end, outputDir: s.outDir,
        });
        if (res.status === 'cancelled') {
            toast(t('cut.cancelled'));
            setBusyUi(false);
            return;
        }
        s.result = res;
        let trashNote = '';
        if (trashAfter) {
            try {
                await invoke('delete_file', { filePath: sourcePath, renameCompressed: false });
                trashNote = t('cut.trashed');
            } catch (err) {
                trashNote = t('cut.trashFailed', { error: errorMessage(err) });
            }
        }
        showDone(res, trashNote);
    } catch (err) {
        toast(t('cut.error', { error: errorMessage(err) }), { error: true, duration: 12000 });
        setBusyUi(false);
    }
}

function fillDone(res, trashNote) {
    $('cutDoneText').textContent = t('cut.doneTitle', {
        seconds: formatNumber(res.elapsed_seconds, 1),
        from: formatTime(duration()),
        to: formatTime(res.output_duration ?? s.end - s.start),
        before: formatSize(s.info.size_bytes),
        after: formatSize(res.output_size_bytes ?? 0),
    });
    $('cutDoneName').textContent = res.output_path;
    const note = $('cutDoneTrash');
    note.textContent = trashNote;
    note.hidden = !trashNote;
}

function showDone(res, trashNote) {
    fillDone(res, trashNote);
    setBusyUi(false);
    $('cutDonePlay').focus();
}

function resetToEmpty() {
    s.info = null;
    s.result = null;
    setFrameMode(false);
    const video = $('cutVideo');
    video.pause();
    video.removeAttribute('src');
    video.load();
    $('cutWork').hidden = true;
    $('cutEmpty').hidden = false;
    $('cutOpenBtn').focus();
}

// =============================================
// Initialisation
// =============================================

export function initCut({ log: logFn } = {}) {
    if (typeof logFn === 'function') log = logFn;

    bindVideo();
    $('cutOpenBtn').addEventListener('click', pickVideo);
    $('cutChangeBtn').addEventListener('click', pickVideo);
    $('cutOutDirBtn').addEventListener('click', chooseOutputDir);
    $('cutRun').addEventListener('click', runCut);
    $('cutCancel').addEventListener('click', () => { invoke('cancel_cut').catch(() => {}); });
    $('cutDoneAgain').addEventListener('click', resetToEmpty);
    $('cutDonePlay').addEventListener('click', () => invoke('play_video', { filePath: s.result?.output_path }).catch((e) => toast(errorMessage(e), { error: true })));
    $('cutDoneReveal').addEventListener('click', () => invoke('open_folder', { filePath: s.result?.output_path }).catch((e) => toast(errorMessage(e), { error: true })));

    $('cutPlay').addEventListener('click', togglePlay);
    $('cutPreviewBtn').addEventListener('click', previewCut);
    $('cutBack10').addEventListener('click', () => setHead(s.head - 10));
    $('cutFwd10').addEventListener('click', () => setHead(s.head + 10));
    $('cutPrevFrame').addEventListener('click', () => setHead(s.head - 1 / fps()));
    $('cutNextFrame').addEventListener('click', () => setHead(s.head + 1 / fps()));
    $('cutSetStart').addEventListener('click', () => setStart(s.head));
    $('cutSetEnd').addEventListener('click', () => setEnd(s.head));
    $('cutStartZero').addEventListener('click', () => setStart(0));
    $('cutGoStart').addEventListener('click', () => setHead(s.start));
    $('cutEndHead').addEventListener('click', () => setEnd(s.head));
    $('cutGoEnd').addEventListener('click', () => setHead(s.end));
    bindTimeInput('cutInStart', setStart);
    bindTimeInput('cutInEnd', setEnd);

    bindDrag($('cutHStart'), (time) => { setStart(time); setHead(s.start); });
    bindDrag($('cutHEnd'), (time) => { setEnd(time); setHead(s.end); });
    bindDrag($('cutTrack'), (time) => setHead(time), { immediate: true });
    bindKeys($('cutHStart'), () => s.start, setStart);
    bindKeys($('cutHEnd'), () => s.end, setEnd);
    bindKeys($('cutTrack'), () => s.head, (time) => setHead(time));

    document.addEventListener('keydown', (event) => {
        if (currentScreen() !== 'cut' || !s.info || s.busy) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const tag = event.target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        const key = event.key.toLowerCase();
        if (key === 'i') { setStart(s.head); event.preventDefault(); }
        else if (key === 'o') { setEnd(s.head); event.preventDefault(); }
    });

    window.addEventListener('router:changed', (event) => {
        if (event.detail?.screen !== 'cut') $('cutVideo').pause();
    });
    window.addEventListener('cut:drop', (event) => { if (typeof event.detail === 'string') loadVideo(event.detail); });
    onLanguageChange(() => {
        if (!s.info) return;
        renderMeta();
        render();
        $('cutPlayText').textContent = $('cutVideo').paused ? t('cut.play') : t('cut.pause');
        if (s.result) fillDone(s.result, $('cutDoneTrash').textContent);
    });

    listen('cut://event', (event) => {
        const { status, progress, speed } = event.payload || {};
        if (status === 'progress' || status === 'started') showProgress(progress, speed);
    }).catch((err) => console.warn('Listener cut://event non disponible:', err));
}

