// Préférences utilisateur persistées dans localStorage (hors profils de compression).
import { t } from './i18n.js';

export const STORAGE_LAST_DIR = 'lastScanDirectory';
export const STORAGE_RECENT_DIRS = 'recentScanDirectories';
export const STORAGE_LAST_MIN_SIZE = 'lastMinSizeGb';
export const STORAGE_DEFAULT_MIN_SIZE = 'defaultMinSizeGb';
export const STORAGE_SCAN_FORMATS = 'scanFormats';
export const STORAGE_RENAME_DEFAULT = 'renameCompressedDefault';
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
