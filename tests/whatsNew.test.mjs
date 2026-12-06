// Contenu « Nouveautés » grand public :  npm run test:js
import test from 'node:test';
import assert from 'node:assert/strict';
import { WHATS_NEW } from '../src/js/whatsNew.js';
import { compareSemver } from '../src/js/semver.js';

test('nouveautés : textes EN et FR présents pour chaque version', () => {
    assert.ok(WHATS_NEW.length > 0);
    for (const release of WHATS_NEW) {
        assert.match(release.version, /^\d+\.\d+\.\d+$/);
        assert.match(release.date, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(release.title.en && release.title.fr, `titre manquant : ${release.version}`);
        assert.ok(release.items.length > 0, `aucun élément : ${release.version}`);
        for (const item of release.items) {
            assert.ok(item.icon && item.en && item.fr, `élément incomplet : ${release.version}`);
        }
    }
});

test('nouveautés : versions classées de la plus récente à la plus ancienne', () => {
    for (let i = 1; i < WHATS_NEW.length; i += 1) {
        assert.ok(compareSemver(WHATS_NEW[i - 1].version, WHATS_NEW[i].version) > 0);
    }
});
