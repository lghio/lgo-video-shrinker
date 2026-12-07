// Préférences utilisateur persistées dans localStorage (hors profils de compression).
import { t } from './i18n.js';

export const STORAGE_LAST_DIR = 'lastScanDirectory';
export const STORAGE_RECENT_DIRS = 'recentScanDirectories';
export const STORAGE_LAST_MIN_SIZE = 'lastMinSizeGb';
export const STORAGE_DEFAULT_MIN_SIZE = 'defaultMinSizeGb';
export const STORAGE_SCAN_FORMATS = 'scanFormats';
export const STORAGE_RENAME_DEFAULT = 'renameCompressedDefault';
export const STORAGE_SCAN_EXCLUSIONS = 'scanExcludedDirectories';
export const RECYCLE_BIN_EXCLUSION = '$Recycle.Bin';
export const MAX_RECENT_DIRS = 5;

export const SUPPORTED_VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.mov', '.avi', '.webm'];

export const FORMAT_DETAILS_KEYS = {
    '.mp4': 'fmt.mp4',
    '.mkv': 'fmt.mkv',
    '.mov': 'fmt.mov',
    '.avi': 'fmt.avi',
    '.webm': 'fmt.webm',
};

export const formatDetail = (ext) => t(FORMAT_DETAILS_KEYS[ext]);

export const MIN_SIZE_OPTIONS = [
    { value: '0', labelKey: 'size.all' },
    { value: '0.1', label: '≥ 100 MB' },
    { value: '0.5', label: '≥ 500 MB' },
    { value: '1', label: '≥ 1 GB' },
    { value: '2', label: '≥ 2 GB' },
    { value: '5', label: '≥ 5 GB' },
];
export const minSizeLabel = (option) => (option.labelKey ? t(option.labelKey) : option.label);
export const FALLBACK_MIN_SIZE = '1';

function store() {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        return null;
    }
}

export function readItem(key) {
    try {
        return store()?.getItem(key) ?? null;
    } catch {
        return null;
    }
}

export function writeItem(key, value) {
    try {
        store()?.setItem(key, value);
    } catch {
        // quota ou stockage indisponible : on ignore
    }
}

export function removeItem(key) {
    try {
        store()?.removeItem(key);
    } catch {
        // ignoré
    }
}

function emitPrefsChanged(key) {
    window.dispatchEvent(new CustomEvent('prefs:changed', { detail: { key } }));
}

const hasMinSizeOption = (value) => MIN_SIZE_OPTIONS.some((opt) => opt.value === value);

export function getDefaultMinSize() {
    const saved = readItem(STORAGE_DEFAULT_MIN_SIZE);
    return saved !== null && hasMinSizeOption(saved) ? saved : FALLBACK_MIN_SIZE;
}

export function setDefaultMinSize(value) {
    if (!hasMinSizeOption(value)) return;
    writeItem(STORAGE_DEFAULT_MIN_SIZE, value);
    emitPrefsChanged(STORAGE_DEFAULT_MIN_SIZE);
}

/** Dernière taille minimale utilisée, sinon la valeur par défaut des Paramètres. */
export function getMinSize() {
    const saved = readItem(STORAGE_LAST_MIN_SIZE);
    return saved !== null && hasMinSizeOption(saved) ? saved : getDefaultMinSize();
}

export function setMinSize(value) {
    if (!hasMinSizeOption(value)) return;
    writeItem(STORAGE_LAST_MIN_SIZE, value);
}

export function getScanFormats() {
    try {
        const parsed = JSON.parse(readItem(STORAGE_SCAN_FORMATS));
        if (Array.isArray(parsed)) {
            const valid = SUPPORTED_VIDEO_EXTENSIONS.filter((ext) => parsed.includes(ext));
            if (valid.length > 0) return valid;
        }
    } catch {
        // valeur absente ou corrompue : tous les formats
    }
    return [...SUPPORTED_VIDEO_EXTENSIONS];
}

export function setScanFormats(list) {
    const valid = SUPPORTED_VIDEO_EXTENSIONS.filter((ext) => (list || []).includes(ext));
    // Une liste vide n'est pas mémorisée (retour à tous les formats au prochain démarrage).
    if (valid.length > 0) writeItem(STORAGE_SCAN_FORMATS, JSON.stringify(valid));
    emitPrefsChanged(STORAGE_SCAN_FORMATS);
}

/** Valeur initiale de la case « renommer » du popup de suppression (cochée par défaut). */
export function getRenameDefault() {
    return readItem(STORAGE_RENAME_DEFAULT) !== 'false';
}

export function setRenameDefault(value) {
    writeItem(STORAGE_RENAME_DEFAULT, value ? 'true' : 'false');
}

/** Picker paths (drive/UNC, including Windows extended-length prefixes). */
function exclusionPath(value) {
    return value.replace(/\//g, '\\')
        .replace(/^\\\\\?\\UNC\\/i, '\\\\')
        .replace(/^\\\\\?\\/, '');
}

const exclusionKey = (value) => exclusionPath(value).replace(/\\+$/, '').toLowerCase();

function normalizeScanExclusions(list) {
    if (!Array.isArray(list)) throw new Error(t('settings.exclude.invalid'));
    const seen = new Set();
    return list.map((value) => {
        if (typeof value !== 'string') throw new Error(t('settings.exclude.invalid'));
        const path = value.trim();
        const key = exclusionKey(path);
        if (key === RECYCLE_BIN_EXCLUSION.toLowerCase()) return RECYCLE_BIN_EXCLUSION;
        const absolute = exclusionPath(path);
        if (!/^[a-z]:\\/i.test(absolute) && !/^\\\\[^\\]+\\[^\\]+(?:\\|$)/.test(absolute)) {
            throw new Error(t('settings.exclude.invalid'));
        }
        return path;
    }).filter((path) => {
        const key = exclusionKey(path);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export function getScanExclusions() {
    const saved = readItem(STORAGE_SCAN_EXCLUSIONS);
    if (saved !== null) {
        try {
            // In particular, [] is a deliberate choice, not a missing preference.
            return normalizeScanExclusions(JSON.parse(saved));
        } catch (error) {
            console.warn('Invalid scan exclusions; using the Recycle Bin default.', error);
        }
    }
    return [RECYCLE_BIN_EXCLUSION];
}

export function setScanExclusions(list) {
    const valid = normalizeScanExclusions(list);
    try {
        const storage = store();
        if (!storage) throw new Error('Storage unavailable');
        storage.setItem(STORAGE_SCAN_EXCLUSIONS, JSON.stringify(valid));
    } catch {
        // Unlike optional UI preferences, exclusion changes must not silently fail.
        throw new Error(t('settings.exclude.storageError'));
    }
    emitPrefsChanged(STORAGE_SCAN_EXCLUSIONS);
}
