// Internationalisation (EN par défaut, FR). Module sans dépendance DOM à l'import : testable avec `node --test`.
import { MESSAGES } from './messages.js';

export const LANGUAGES = ['en', 'fr'];
export const DEFAULT_LANGUAGE = 'en';
export const STORAGE_LANGUAGE = 'uiLanguage';

const LOCALES = { en: 'en-US', fr: 'fr-FR' };

let current = null;
const listeners = [];

export const isSupportedLanguage = (lang) => LANGUAGES.includes(lang);

function readStored() {
    try {
        return globalThis.localStorage?.getItem(STORAGE_LANGUAGE) ?? null;
    } catch {
        return null;
    }
}

export function getLanguage() {
    if (!current) {
        const stored = readStored();
        current = isSupportedLanguage(stored) ? stored : DEFAULT_LANGUAGE;
    }
    return current;
}

export function getLocale() {
    return LOCALES[getLanguage()];
}

/** Traduit une clé ; les `{param}` sont remplacés. Une clé inconnue est renvoyée telle quelle. */
export function t(key, params) {
    const entry = MESSAGES[key];
    if (!entry) return key;
    const raw = entry[getLanguage()] ?? entry.en;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

/** Pluriel : utilise `<key>.one` / `<key>.other` (le français traite 0 comme un singulier). */
export function tn(key, count, params = {}) {
    const one = getLanguage() === 'fr' ? count < 2 : count === 1;
    return t(`${key}.${one ? 'one' : 'other'}`, { n: count, ...params });
}

/** Applique data-i18n (texte), data-i18n-html (HTML de confiance) et data-i18n-attr (« attr:clé;attr:clé »). */
export function applyTranslations(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
    root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
        el.dataset.i18nAttr.split(';').forEach((pair) => {
            const [attr, key] = pair.split(':').map((s) => s.trim());
            if (attr && key) el.setAttribute(attr, t(key));
        });
    });
    if (root === document) document.documentElement.lang = getLanguage();
}

/** Enregistre un rappel exécuté après chaque changement de langue (après applyTranslations). */
export function onLanguageChange(fn) {
    listeners.push(fn);
}

/** Initialise la langue au démarrage : traduit le HTML statique. */
export function initLanguage() {
    applyTranslations();
}

/** Change la langue, la mémorise, retraduit le HTML statique puis notifie les modules dynamiques. */
export function setLanguage(lang) {
    if (!isSupportedLanguage(lang)) return false;
    current = lang;
    try {
        globalThis.localStorage?.setItem(STORAGE_LANGUAGE, lang);
    } catch {
        // stockage indisponible : la langue ne vaut que pour la session
    }
    if (typeof document !== 'undefined') applyTranslations();
    listeners.forEach((fn) => fn(lang));
    return true;
}
