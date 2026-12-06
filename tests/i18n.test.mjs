// Tests de l'internationalisation (EN par défaut, FR) :
//   npm run test:js   (= node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
    clear() { this.map.clear(); }
}
globalThis.localStorage = new MemoryStorage();

const I = await import('../src/js/i18n.js');
const { MESSAGES } = await import('../src/js/messages.js');
const P = await import('../src/js/profiles.js');

test('langue par défaut : anglais', () => {
    assert.equal(I.getLanguage(), 'en');
    assert.equal(I.t('nav.settings'), 'Settings');
});

test('changement de langue : FR, mémorisée, valeur invalide ignorée', () => {
    assert.equal(I.setLanguage('fr'), true);
    assert.equal(I.t('nav.settings'), 'Paramètres');
    assert.equal(globalThis.localStorage.getItem(I.STORAGE_LANGUAGE), 'fr');
    assert.equal(I.setLanguage('de'), false);
    assert.equal(I.getLanguage(), 'fr');
    I.setLanguage('en');
});

test('paramètres, clé inconnue et pluriels', () => {
    assert.equal(I.t('scan.progress', { current: 2, total: 5 }), 'Analyzing: 2 / 5 videos…');
    assert.equal(I.t('clé.inconnue'), 'clé.inconnue');
    assert.equal(I.tn('life.video', 1), '1 video');
    assert.equal(I.tn('life.video', 0), '0 videos');
    I.setLanguage('fr');
    assert.equal(I.tn('life.video', 0), '0 vidéo');
    assert.equal(I.tn('life.video', 2), '2 vidéos');
    I.setLanguage('en');
});

test('chaque message possède une traduction EN et FR non vide', () => {
    for (const [key, entry] of Object.entries(MESSAGES)) {
        assert.ok(entry.en && entry.fr, `traduction manquante : ${key}`);
    }
});

test('les paramètres {…} sont identiques en EN et FR', () => {
    const params = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    for (const [key, entry] of Object.entries(MESSAGES)) {
        assert.equal(params(entry.en), params(entry.fr), `paramètres différents : ${key}`);
    }
});

test('toutes les clés utilisées par index.html et les modules existent', () => {
    const used = new Set();
    const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
    for (const m of html.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)) used.add(m[1]);
    for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) {
        m[1].split(';').forEach((pair) => used.add(pair.split(':')[1].trim()));
    }
    const jsDir = new URL('../src/js/', import.meta.url);
    for (const file of readdirSync(jsDir).filter((f) => f.endsWith('.js') && f !== 'messages.js')) {
        const src = readFileSync(new URL(file, jsDir), 'utf8');
        for (const m of src.matchAll(/\bt\('([\w.]+)'/g)) used.add(m[1]);
        for (const m of src.matchAll(/\btn\('([\w.]+)'/g)) { used.add(`${m[1]}.one`); used.add(`${m[1]}.other`); }
    }
    const missing = [...used].filter((key) => !MESSAGES[key]);
    assert.deepEqual(missing, []);
});

test('profils : messages de validation et noms par défaut suivent la langue', () => {
    I.setLanguage('en');
    const errors = P.validateProfile({ name: '', codec: 'h264', maxWidth: 1280, crf: 23, preset: 'fast', audio: 'auto', encoder: 'auto', extraArgs: '' });
    assert.equal(errors[0].message, 'The profile name is required.');
    assert.equal(P.suggestCopyName('Fast', [{ name: 'Fast' }]), 'Fast (copy)');
    assert.deepEqual(P.seedFromLegacy().map((p) => p.name), ['Fast', 'Balanced', 'Slow']);
    I.setLanguage('fr');
    assert.equal(P.suggestCopyName('Rapide', [{ name: 'Rapide' }]), 'Rapide (copie)');
});
