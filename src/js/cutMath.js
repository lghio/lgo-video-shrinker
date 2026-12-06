// Calculs purs de l'écran « Couper une vidéo » (sans DOM ni Tauri : testable avec `node --test`).

/** Durée minimale conservée (secondes) : alignée sur le backend (`start_cut`). */
export const MIN_KEPT_SECONDS = 0.5;

/** « 1:22:10 » ou, avec `withMs`, « 1:22:10.250 ». */
export function formatTime(seconds, withMs = false) {
    const total = Math.max(0, Number(seconds) || 0);
    const whole = Math.floor(total);
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const s = whole % 60;
    const base = `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    if (!withMs) return base;
    const ms = Math.min(999, Math.floor((total - whole) * 1000 + 1e-6));
    return `${base}.${String(ms).padStart(3, '0')}`;
}

/** « H:MM:SS.mmm », « MM:SS » ou « SS » (virgule ou point décimal) → secondes, ou `null` si invalide. */
export function parseTime(text) {
    const parts = String(text ?? '').trim().replace(',', '.').split(':');
    if (parts.length === 0 || parts.length > 3) return null;
    let total = 0;
    for (const part of parts) {
        if (!/^\d+(\.\d+)?$/.test(part)) return null;
        total = total * 60 + Number(part);
    }
    return total;
}

export function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

/** Pas d'un déplacement clavier : 1 s, Maj = 10 s, Ctrl = 1 image. */
export function keyboardStep({ shiftKey = false, ctrlKey = false } = {}, fps = 25) {
    if (ctrlKey) return 1 / (fps > 0 ? fps : 25);
    return shiftKey ? 10 : 1;
}

/** Applique un nouveau début en gardant au moins `MIN_KEPT_SECONDS` avant la fin. */
export function withStart(time, end) {
    return clamp(time, 0, Math.max(0, end - MIN_KEPT_SECONDS));
}

/** Applique une nouvelle fin en gardant au moins `MIN_KEPT_SECONDS` après le début. */
export function withEnd(time, start, duration) {
    return clamp(time, Math.min(duration, start + MIN_KEPT_SECONDS), duration);
}

/** Taille estimée proportionnelle à la durée conservée. */
export function estimateSize(totalBytes, totalDuration, keptDuration) {
    if (!(totalDuration > 0)) return 0;
    return Math.round(totalBytes * (clamp(keptDuration, 0, totalDuration) / totalDuration));
}
