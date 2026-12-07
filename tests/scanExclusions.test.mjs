import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
    getScanExclusions, setScanExclusions, STORAGE_SCAN_EXCLUSIONS, RECYCLE_BIN_EXCLUSION,
} from '../src/js/prefs.js';

class MemoryStorage {
    values = new Map();
    getItem(key) { return this.values.get(key) ?? null; }
    setItem(key, value) { this.values.set(key, String(value)); }
}

globalThis.window = new EventTarget();
beforeEach(() => { globalThis.localStorage = new MemoryStorage(); });

test('absent/corrupt preferences use the Recycle Bin default, returned as a fresh list', (context) => {
    const warning = context.mock.method(console, 'warn', () => {});
    const defaults = getScanExclusions();
    assert.deepEqual(defaults, [RECYCLE_BIN_EXCLUSION]);
    defaults.pop();
    assert.deepEqual(getScanExclusions(), [RECYCLE_BIN_EXCLUSION]);
    for (const raw of ['broken', 'null', '{}', '["relative"]', '[42]']) {
        localStorage.setItem(STORAGE_SCAN_EXCLUSIONS, raw);
        assert.deepEqual(getScanExclusions(), [RECYCLE_BIN_EXCLUSION]);
    }
    assert.equal(warning.mock.callCount(), 5);
});

test('explicit empty list persists; default can be removed and restored without losing custom folders', () => {
    const folder = String.raw`D:\Private`;
    setScanExclusions([RECYCLE_BIN_EXCLUSION, folder]);
    assert.deepEqual(getScanExclusions(), [RECYCLE_BIN_EXCLUSION, folder]);
    setScanExclusions([folder]);
    assert.deepEqual(getScanExclusions(), [folder]);
    setScanExclusions([]);
    assert.equal(localStorage.getItem(STORAGE_SCAN_EXCLUSIONS), '[]');
    assert.deepEqual(getScanExclusions(), []);
    setScanExclusions([RECYCLE_BIN_EXCLUSION, folder]);
    assert.deepEqual(getScanExclusions(), [RECYCLE_BIN_EXCLUSION, folder]);
});

test('custom folders persist and Windows casing, separators and long prefixes are deduplicated', () => {
    const drive = String.raw`C:\Private`;
    const unc = String.raw`\\server\share\Private`;
    const markup = String.raw`C:\<b>personal & private</b>`;
    setScanExclusions([
        '$recycle.bin', RECYCLE_BIN_EXCLUSION, drive, 'c:/PRIVATE/',
        String.raw`\\?\C:\Private`, unc, String.raw`\\?\UNC\SERVER\SHARE\PRIVATE`,
        'D:\\', markup,
    ]);
    assert.deepEqual(getScanExclusions(), [RECYCLE_BIN_EXCLUSION, drive, unc, 'D:\\', markup]);
    // Reads come from storage, including after a new session (no in-memory-only state).
    const saved = localStorage.getItem(STORAGE_SCAN_EXCLUSIONS);
    globalThis.localStorage = new MemoryStorage();
    localStorage.setItem(STORAGE_SCAN_EXCLUSIONS, saved);
    assert.deepEqual(getScanExclusions(), [RECYCLE_BIN_EXCLUSION, drive, unc, 'D:\\', markup]);
});

test('relative/invalid values are rejected without overwriting exclusions', () => {
    setScanExclusions([]);
    for (const value of ['relative', 'C:relative', 'C:', '\\rooted', '\\\\server', '', 42, null]) {
        assert.throws(() => setScanExclusions([value]));
        assert.deepEqual(getScanExclusions(), []);
    }
});

test('storage failures surface an error rather than claiming the change was saved', () => {
    setScanExclusions([]);
    localStorage.setItem = () => { throw new Error('QuotaExceeded'); };
    assert.throws(() => setScanExclusions([RECYCLE_BIN_EXCLUSION]), /Unable to save/);
    assert.deepEqual(getScanExclusions(), []);
    delete globalThis.localStorage;
    assert.throws(() => setScanExclusions([]), /Unable to save/);
});
