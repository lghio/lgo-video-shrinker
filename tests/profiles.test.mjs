// Tests unitaires des modules purs du frontend (sans dépendance) :
//   npm run test:js   (= node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';

// localStorage en mémoire (les modules le lisent paresseusement via globalThis).
class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
    clear() { this.map.clear(); }
}
globalThis.localStorage = new MemoryStorage();

const P = await import('../src/js/profiles.js');
const { setLanguage } = await import('../src/js/i18n.js');
// Les assertions ci-dessous portent sur les libellés français (la langue par défaut de l'application est l'anglais).
setLanguage('fr');
const { compareSemver, isNewerVersion } = await import('../src/js/semver.js');

const reset = () => globalThis.localStorage.clear();
const valid = (over = {}) => ({
    name: 'Test', codec: 'h264', maxWidth: 1280, crf: 23, preset: 'fast', audio: 'auto', encoder: 'auto', extraArgs: '', ...over,
});

test('migration depuis rien : 3 profils ordinaires, défaut = Équilibré', () => {
    reset();
    const profiles = P.loadProfiles();
    assert.deepEqual(profiles.map((p) => p.name), ['Rapide', 'Équilibré', 'Lent']);
    assert.deepEqual(profiles.map((p) => [p.maxWidth, p.crf, p.preset]), [[480, 28, 'fast'], [1280, 23, 'fast'], [0, 20, 'medium']]);
    assert.equal(P.getDefaultProfile().name, 'Équilibré');
    assert.ok(profiles.every((p) => p.codec === 'h264'));
    // aucun profil figé : tous supprimables sauf le défaut
    assert.equal(P.canDeleteProfile(profiles[0].id).ok, true);
    assert.equal(P.canDeleteProfile(P.getDefaultProfile().id).ok, false);
});

test('migration depuis selectedVideoCodec=hevc : profil « Équilibré HEVC » par défaut, ancienne clé supprimée', () => {
    reset();
    localStorage.setItem('selectedVideoCodec', 'hevc');
    const profiles = P.loadProfiles();
    assert.equal(profiles.length, 4);
    const def = P.getDefaultProfile();
    assert.equal(def.name, 'Équilibré HEVC');
    assert.deepEqual([def.codec, def.maxWidth, def.crf, def.preset], ['hevc', 1280, 25, 'fast']);
    assert.equal(localStorage.getItem('selectedVideoCodec'), null);
});

test('migration depuis selectedVideoCodec=h264 : pas de profil HEVC', () => {
    reset();
    localStorage.setItem('selectedVideoCodec', 'h264');
    assert.equal(P.loadProfiles().length, 3);
});

test('refus de suppression du profil par défaut et du dernier profil', () => {
    reset();
    const [rapide, equilibre, lent] = P.loadProfiles();
    assert.equal(P.deleteProfile(equilibre.id).ok, false);
    assert.equal(P.deleteProfile(rapide.id).ok, true);
    assert.equal(P.deleteProfile(lent.id).ok, true);
    assert.equal(P.loadProfiles().length, 1);
    // dernier profil = défaut : refusé
    assert.equal(P.deleteProfile(equilibre.id).ok, false);
    assert.equal(P.loadProfiles().length, 1);
});

test('nom dupliqué (insensible à la casse) et nom vide refusés', () => {
    reset();
    P.loadProfiles();
    const dup = P.createProfile(valid({ name: 'équilibré' }));
    assert.equal(dup.ok, false);
    assert.equal(dup.errors[0].message, 'Un profil porte déjà ce nom.');
    const empty = P.createProfile(valid({ name: '   ' }));
    assert.equal(empty.errors[0].message, 'Le nom du profil est obligatoire.');
    assert.equal(P.createProfile(valid({ name: 'x'.repeat(41) })).ok, false);
    assert.equal(P.createProfile(valid({ name: 'x'.repeat(40) })).ok, true);
});

test('renommer un profil avec son propre nom est autorisé', () => {
    reset();
    const [rapide] = P.loadProfiles();
    assert.equal(P.updateProfile(rapide.id, { ...rapide, crf: 30 }).ok, true);
    assert.equal(P.getProfileById(rapide.id).crf, 30);
});

test('JSON corrompu → re-seed de la migration', () => {
    reset();
    localStorage.setItem('compressionProfiles', '{pas du json');
    const profiles = P.loadProfiles();
    assert.equal(profiles.length, 3);
    assert.equal(P.getDefaultProfile().name, 'Équilibré');
});

test('profils invalides écartés, valeurs hors plage corrigées sans planter', () => {
    reset();
    localStorage.setItem('compressionProfiles', JSON.stringify({
        version: 1,
        profiles: [
            { id: 'a', name: 'Bon', codec: 'h264', maxWidth: 1280, crf: 999, preset: 'turbo', audio: 'auto', encoder: 'auto', extraArgs: '' },
            { id: 'b', name: '' },
            null,
            'texte',
            { id: 'c', name: 'bon' }, // doublon de nom (casse)
            { id: 'a', name: 'Même id' },
        ],
    }));
    localStorage.setItem('defaultProfileId', 'inexistant');
    const profiles = P.loadProfiles();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].crf, 34); // borné
    assert.equal(profiles[0].preset, 'fast'); // valeur par défaut
    assert.equal(P.getDefaultProfile().id, 'a'); // défaut retombé sur le premier
    assert.equal(P.validateProfile(profiles[0]).length, 0);
});

test('aucun profil valide → re-seed', () => {
    reset();
    localStorage.setItem('compressionProfiles', JSON.stringify({ version: 1, profiles: [{ name: '' }, 42] }));
    assert.equal(P.loadProfiles().length, 3);
});

test('bornes du CRF (18..34, entier)', () => {
    for (const crf of [18, 34, 23]) assert.equal(P.validateProfile(valid({ crf })).length, 0, `crf ${crf}`);
    for (const crf of [17, 35, 22.5, NaN, '23']) {
        assert.ok(P.validateProfile(valid({ crf })).some((e) => e.field === 'crf'), `crf ${crf}`);
    }
});

test('validation des autres champs', () => {
    assert.ok(P.validateProfile(valid({ codec: 'av1' })).some((e) => e.field === 'codec'));
    assert.ok(P.validateProfile(valid({ maxWidth: 720 })).some((e) => e.field === 'maxWidth'));
    assert.ok(P.validateProfile(valid({ preset: 'veryslow' })).some((e) => e.field === 'preset'));
    assert.ok(P.validateProfile(valid({ audio: 'mp3' })).some((e) => e.field === 'audio'));
    assert.ok(P.validateProfile(valid({ encoder: 'gpu' })).some((e) => e.field === 'encoder'));
    assert.ok(P.validateProfile(valid({ extraArgs: 'a'.repeat(501) })).some((e) => e.field === 'extraArgs'));
    assert.equal(P.validateProfile(valid({ maxWidth: 0 })).length, 0);
});

test('duplication : suffixe « (copie) » dédoublonné et ≤ 40 caractères', () => {
    reset();
    const [rapide] = P.loadProfiles();
    const c1 = P.duplicateProfile(rapide.id).profile;
    const c2 = P.duplicateProfile(rapide.id).profile;
    assert.equal(c1.name, 'Rapide (copie)');
    assert.equal(c2.name, 'Rapide (copie 2)');
    assert.notEqual(c1.id, rapide.id);
    const long = P.createProfile(valid({ name: 'y'.repeat(40) })).profile;
    const c3 = P.duplicateProfile(long.id).profile;
    assert.ok(c3.name.length <= 40 && c3.name.endsWith(' (copie)'));
});

test('profil sélectionné : dernier utilisé, sinon défaut ; suppression → retour au défaut', () => {
    reset();
    const [rapide, equilibre] = P.loadProfiles();
    assert.equal(P.resolveSelectedProfile().id, equilibre.id);
    P.setLastUsedProfileId(rapide.id);
    assert.equal(P.resolveSelectedProfile().id, rapide.id);
    P.deleteProfile(rapide.id);
    assert.equal(P.resolveSelectedProfile().id, equilibre.id);
    assert.equal(P.setLastUsedProfileId('inconnu'), false);
});

test('changer le profil par défaut', () => {
    reset();
    const [rapide] = P.loadProfiles();
    assert.equal(P.setDefaultProfile(rapide.id), true);
    assert.equal(P.getDefaultProfile().id, rapide.id);
    assert.equal(P.setDefaultProfile('inconnu'), false);
});

test('toBackendProfile / describeProfile', () => {
    const p = { id: 'x', name: 'Équilibré', codec: 'h264', maxWidth: 1280, crf: 23, preset: 'fast', audio: 'auto', encoder: 'auto', extraArgs: '', junk: 1 };
    assert.deepEqual(Object.keys(P.toBackendProfile(p)), ['id', 'name', 'codec', 'maxWidth', 'crf', 'preset', 'audio', 'encoder', 'extraArgs']);
    assert.equal(P.describeProfile(p), 'Équilibré — h264, 1280 px, CRF 23, fast');
    assert.equal(P.describeProfile({ ...p, maxWidth: 0 }), 'Équilibré — h264, résolution d\'origine, CRF 23, fast');
});

test('SemVer : comparaison', () => {
    assert.equal(compareSemver('2.0.0', '2.0.0'), 0);
    assert.equal(compareSemver('v2.1.0', '2.0.9'), 1);
    assert.equal(compareSemver('2.0.0', '10.0.0'), -1);
    assert.equal(compareSemver('2.10.0', '2.9.0'), 1);
    assert.equal(compareSemver('3.0.0-beta.1', '3.0.0'), -1);
    assert.equal(compareSemver('3.0.0-beta.2', '3.0.0-beta.10'), -1);
    assert.equal(compareSemver('3.0.0+build', '3.0.0'), 0);
    assert.equal(compareSemver('abc', '1.0.0'), null);
    assert.equal(isNewerVersion('2.1.0', '2.0.0'), true);
    assert.equal(isNewerVersion('2.0.0', '2.0.0'), false);
    assert.equal(isNewerVersion('x', '2.0.0'), false);
});
