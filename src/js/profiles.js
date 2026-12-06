// Modèle, stockage (localStorage) et migration des profils de compression FFmpeg.
// Module sans dépendance DOM : testable avec `node --test` (voir tests/profiles.test.mjs).
import { t } from './i18n.js';

export const PROFILES_KEY = 'compressionProfiles';
export const DEFAULT_PROFILE_KEY = 'defaultProfileId';
export const LAST_USED_PROFILE_KEY = 'lastUsedProfileId';
export const LEGACY_CODEC_KEY = 'selectedVideoCodec';
export const PROFILES_VERSION = 1;

export const CODECS = ['h264', 'hevc'];
export const MAX_WIDTHS = [0, 480, 1280, 1920];
export const PRESETS = ['fast', 'medium', 'slow'];
export const AUDIOS = ['auto', 'aac128', 'aac192'];
export const ENCODERS = ['auto', 'cpu'];
export const CRF_MIN = 18;
export const CRF_MAX = 34;
export const NAME_MAX = 40;
export const EXTRA_ARGS_MAX = 500;

export const CODEC_LABELS = { h264: 'H.264', hevc: 'H.265 / HEVC' };
export const presetLabel = (preset) => t(`prof.preset.${preset}`);

function storage() {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        return null;
    }
}

function read(key) {
    try {
        return storage()?.getItem(key) ?? null;
    } catch {
        return null;
    }
}

function write(key, value) {
    try {
        storage()?.setItem(key, value);
    } catch {
        // quota atteint ou stockage indisponible
    }
}

function remove(key) {
    try {
        storage()?.removeItem(key);
    } catch {
        // ignoré
    }
}

function emitChanged() {
    if (typeof globalThis.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        globalThis.dispatchEvent(new CustomEvent('profiles:changed'));
    }
}

export function newProfileId() {
    return `p_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}

const nameKey = (name) => String(name ?? '').trim().toLowerCase();

/**
 * Valide un profil (données de formulaire ou stockage).
 * @param {object} data
 * @param {{ profiles?: object[], ignoreId?: string|null }} [ctx] profils existants pour l'unicité du nom
 * @returns {{ field: string, message: string }[]} erreurs dans la langue de l'interface (vide si valide)
 */
export function validateProfile(data, { profiles = [], ignoreId = null } = {}) {
    const errors = [];
    const push = (field, message) => errors.push({ field, message });
    const p = data && typeof data === 'object' ? data : {};

    const name = typeof p.name === 'string' ? p.name.trim() : '';
    if (!name) {
        push('name', t('prof.err.nameRequired'));
    } else if (name.length > NAME_MAX) {
        push('name', t('prof.err.nameTooLong', { max: NAME_MAX }));
    } else if (profiles.some((other) => other.id !== ignoreId && nameKey(other.name) === nameKey(name))) {
        push('name', t('prof.err.nameDuplicate'));
    }
    if (!CODECS.includes(p.codec)) push('codec', t('prof.err.codec'));
    if (!MAX_WIDTHS.includes(p.maxWidth)) push('maxWidth', t('prof.err.width'));
    if (!Number.isInteger(p.crf) || p.crf < CRF_MIN || p.crf > CRF_MAX) {
        push('crf', t('prof.err.crf', { min: CRF_MIN, max: CRF_MAX }));
    }
    if (!PRESETS.includes(p.preset)) push('preset', t('prof.err.preset'));
    if (!AUDIOS.includes(p.audio)) push('audio', t('prof.err.audio'));
    if (!ENCODERS.includes(p.encoder)) push('encoder', t('prof.err.encoder'));
    if (typeof p.extraArgs !== 'string') {
        push('extraArgs', t('prof.err.extraInvalid'));
    } else if (p.extraArgs.length > EXTRA_ARGS_MAX) {
        push('extraArgs', t('prof.err.extraTooLong', { max: EXTRA_ARGS_MAX }));
    }
    return errors;
}

const clampCrf = (value, fallback) => {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(CRF_MAX, Math.max(CRF_MIN, n));
};

/**
 * Corrige un profil issu du stockage (valeurs hors plage ramenées aux valeurs par défaut).
 * @returns {object|null} null si le profil est inutilisable (pas d'objet, pas de nom)
 */
export function sanitizeProfile(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, NAME_MAX) : '';
    if (!name) return null;
    const maxWidth = Number(raw.maxWidth);
    return {
        id: typeof raw.id === 'string' && raw.id ? raw.id : newProfileId(),
        name,
        codec: CODECS.includes(raw.codec) ? raw.codec : 'h264',
        maxWidth: MAX_WIDTHS.includes(maxWidth) ? maxWidth : 1280,
        crf: clampCrf(raw.crf, 23),
        preset: PRESETS.includes(raw.preset) ? raw.preset : 'fast',
        audio: AUDIOS.includes(raw.audio) ? raw.audio : 'auto',
        encoder: ENCODERS.includes(raw.encoder) ? raw.encoder : 'auto',
        extraArgs: typeof raw.extraArgs === 'string' ? raw.extraArgs.slice(0, EXTRA_ARGS_MAX) : '',
    };
}

/** Normalise les champs saisis dans un formulaire (nombres, espaces). */
export function normalizeProfileInput(data) {
    return {
        ...data,
        name: typeof data?.name === 'string' ? data.name.trim() : data?.name,
        maxWidth: Number(data?.maxWidth),
        crf: Number(data?.crf),
        extraArgs: typeof data?.extraArgs === 'string' ? data.extraArgs.trim() : data?.extraArgs,
    };
}

function persist(profiles) {
    write(PROFILES_KEY, JSON.stringify({ version: PROFILES_VERSION, profiles }));
}

function readStored() {
    const raw = read(PROFILES_KEY);
    if (raw === null) return null;
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return [];
    }
    const list = Array.isArray(parsed) ? parsed : parsed?.profiles;
    if (!Array.isArray(list)) return [];
    const seenIds = new Set();
    const seenNames = new Set();
    const out = [];
    for (const item of list) {
        const profile = sanitizeProfile(item);
        if (!profile || seenIds.has(profile.id) || seenNames.has(nameKey(profile.name))) continue;
        seenIds.add(profile.id);
        seenNames.add(nameKey(profile.name));
        out.push(profile);
    }
    return out;
}

/**
 * Migration du premier lancement v3 : crée les profils « ordinaires » reproduisant
 * les anciens réglages et définit le profil par défaut.
 * Les anciennes clés `selectedVideoCodec` sont consommées puis supprimées.
 * @returns {object[]} les profils créés
 */
export function seedFromLegacy() {
    const base = { audio: 'auto', encoder: 'auto', extraArgs: '' };
    const profiles = [
        { id: newProfileId(), name: t('prof.seed.fast'), codec: 'h264', maxWidth: 480, crf: 28, preset: 'fast', ...base },
        { id: newProfileId(), name: t('prof.seed.balanced'), codec: 'h264', maxWidth: 1280, crf: 23, preset: 'fast', ...base },
        { id: newProfileId(), name: t('prof.seed.slow'), codec: 'h264', maxWidth: 0, crf: 20, preset: 'medium', ...base },
    ];
    let defaultId = profiles[1].id;
    if (read(LEGACY_CODEC_KEY) === 'hevc') {
        const hevc = { id: newProfileId(), name: t('prof.seed.balancedHevc'), codec: 'hevc', maxWidth: 1280, crf: 25, preset: 'fast', ...base };
        profiles.push(hevc);
        defaultId = hevc.id;
    }
    persist(profiles);
    write(DEFAULT_PROFILE_KEY, defaultId);
    remove(LEGACY_CODEC_KEY);
    remove(LAST_USED_PROFILE_KEY);
    emitChanged();
    return profiles.map((p) => ({ ...p }));
}

/**
 * Charge les profils. Une donnée absente ou entièrement invalide déclenche la migration ;
 * une donnée partiellement invalide est corrigée/écartée et réécrite.
 */
export function loadProfiles() {
    const stored = readStored();
    if (stored === null || stored.length === 0) return seedFromLegacy();
    const rawNow = read(PROFILES_KEY);
    const cleaned = JSON.stringify({ version: PROFILES_VERSION, profiles: stored });
    if (rawNow !== cleaned) persist(stored);
    // Le défaut doit exister : sinon, on retombe sur le premier profil.
    if (!stored.some((p) => p.id === read(DEFAULT_PROFILE_KEY))) write(DEFAULT_PROFILE_KEY, stored[0].id);
    return stored.map((p) => ({ ...p }));
}

export function saveProfiles(profiles) {
    persist(profiles);
    emitChanged();
}

export function getProfileById(id) {
    return loadProfiles().find((p) => p.id === id) ?? null;
}

export function getDefaultProfile() {
    const profiles = loadProfiles();
    return profiles.find((p) => p.id === read(DEFAULT_PROFILE_KEY)) ?? profiles[0];
}

export function setDefaultProfile(id) {
    if (!loadProfiles().some((p) => p.id === id)) return false;
    write(DEFAULT_PROFILE_KEY, id);
    emitChanged();
    return true;
}

export function getLastUsedProfileId() {
    return read(LAST_USED_PROFILE_KEY);
}

export function setLastUsedProfileId(id) {
    if (!loadProfiles().some((p) => p.id === id)) return false;
    write(LAST_USED_PROFILE_KEY, id);
    return true;
}

/** Profil à présélectionner : dernier utilisé s'il existe encore, sinon le défaut. */
export function resolveSelectedProfile() {
    const profiles = loadProfiles();
    const last = profiles.find((p) => p.id === read(LAST_USED_PROFILE_KEY));
    return last ?? profiles.find((p) => p.id === read(DEFAULT_PROFILE_KEY)) ?? profiles[0];
}

/**
 * @returns {{ ok: true, profile: object } | { ok: false, errors: {field:string,message:string}[] }}
 */
export function createProfile(data) {
    const profiles = loadProfiles();
    const input = normalizeProfileInput(data);
    const errors = validateProfile(input, { profiles });
    if (errors.length > 0) return { ok: false, errors };
    const profile = sanitizeProfile({ ...input, id: newProfileId() });
    saveProfiles([...profiles, profile]);
    return { ok: true, profile: { ...profile } };
}

export function updateProfile(id, data) {
    const profiles = loadProfiles();
    const index = profiles.findIndex((p) => p.id === id);
    if (index === -1) return { ok: false, errors: [{ field: 'id', message: t('prof.err.gone') }] };
    const input = normalizeProfileInput(data);
    const errors = validateProfile(input, { profiles, ignoreId: id });
    if (errors.length > 0) return { ok: false, errors };
    const profile = sanitizeProfile({ ...input, id });
    profiles[index] = profile;
    saveProfiles(profiles);
    return { ok: true, profile: { ...profile } };
}

/** Propose un nom « X (copy) » unique (et ≤ 40 caractères). */
export function suggestCopyName(name, profiles = loadProfiles()) {
    const taken = new Set(profiles.map((p) => nameKey(p.name)));
    for (let n = 1; n < 1000; n++) {
        const suffix = n === 1 ? t('prof.copy') : t('prof.copyN', { n });
        const candidate = `${String(name).slice(0, NAME_MAX - suffix.length).trimEnd()}${suffix}`;
        if (!taken.has(nameKey(candidate))) return candidate;
    }
    const suffix = t('prof.copy');
    return `${String(name).slice(0, NAME_MAX - suffix.length)}${suffix}`;
}

export function duplicateProfile(id) {
    const profiles = loadProfiles();
    const source = profiles.find((p) => p.id === id);
    if (!source) return { ok: false, errors: [{ field: 'id', message: t('prof.err.gone') }] };
    return createProfile({ ...source, name: suggestCopyName(source.name, profiles) });
}

/** Un profil est supprimable sauf s'il est le profil par défaut ou le dernier restant. */
export function canDeleteProfile(id) {
    const profiles = loadProfiles();
    if (!profiles.some((p) => p.id === id)) return { ok: false, reason: t('prof.err.gone') };
    if (profiles.length <= 1) return { ok: false, reason: t('prof.err.keepOne') };
    if (getDefaultProfile().id === id) return { ok: false, reason: t('prof.err.isDefault') };
    return { ok: true, reason: '' };
}

export function deleteProfile(id) {
    const check = canDeleteProfile(id);
    if (!check.ok) return { ok: false, error: check.reason };
    saveProfiles(loadProfiles().filter((p) => p.id !== id));
    if (read(LAST_USED_PROFILE_KEY) === id) remove(LAST_USED_PROFILE_KEY);
    return { ok: true };
}

/** Résumé lisible pour les logs : « Équilibré — h264, 1280 px, CRF 23, fast ». */
export function describeProfile(profile) {
    const width = profile.maxWidth > 0 ? `${profile.maxWidth} px` : t('prof.describe.original');
    const encoder = profile.encoder === 'cpu' ? ', CPU' : '';
    return `${profile.name} — ${profile.codec}, ${width}, CRF ${profile.crf}, ${profile.preset}${encoder}`;
}

/** Objet envoyé tel quel au backend (`start_compression` / `preview_ffmpeg_command`). */
export function toBackendProfile(profile) {
    return {
        id: profile.id,
        name: profile.name,
        codec: profile.codec,
        maxWidth: profile.maxWidth,
        crf: profile.crf,
        preset: profile.preset,
        audio: profile.audio,
        encoder: profile.encoder,
        extraArgs: profile.extraArgs ?? '',
    };
}
