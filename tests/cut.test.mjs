import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MIN_KEPT_SECONDS, estimateSize, formatTime, keyboardStep, parseTime, withEnd, withStart,
} from '../src/js/cutMath.js';
import { MESSAGES } from '../src/js/messages.js';

test('formatTime formate en H:MM:SS(.mmm)', () => {
    assert.equal(formatTime(0), '0:00:00');
    assert.equal(formatTime(4930), '1:22:10');
    assert.equal(formatTime(8072.25, true), '2:14:32.250');
    assert.equal(formatTime(-3), '0:00:00');
});

test('parseTime accepte H:MM:SS.mmm, MM:SS, SS, virgule décimale et refuse le reste', () => {
    assert.equal(parseTime('1:22:10'), 4930);
    assert.equal(parseTime('1:22:10.500'), 4930.5);
    assert.equal(parseTime('02:30'), 150);
    assert.equal(parseTime('45'), 45);
    assert.equal(parseTime('0:00:01,5'), 1.5);
    assert.equal(parseTime(''), null);
    assert.equal(parseTime('abc'), null);
    assert.equal(parseTime('1:2:3:4'), null);
    assert.equal(parseTime('-5'), null);
});

test('formatTime/parseTime sont réciproques', () => {
    for (const t of [0, 1.25, 59.999, 3600, 8072.5]) {
        assert.ok(Math.abs(parseTime(formatTime(t, true)) - t) < 0.002, String(t));
    }
});

test('début et fin gardent toujours au moins la durée minimale', () => {
    assert.equal(withStart(100, 50), 50 - MIN_KEPT_SECONDS);
    assert.equal(withStart(-5, 50), 0);
    assert.equal(withEnd(10, 20, 100), 20 + MIN_KEPT_SECONDS);
    assert.equal(withEnd(500, 20, 100), 100);
});

test('keyboardStep : 1 s, Maj 10 s, Ctrl 1 image', () => {
    assert.equal(keyboardStep({}, 60), 1);
    assert.equal(keyboardStep({ shiftKey: true }, 60), 10);
    assert.equal(keyboardStep({ ctrlKey: true }, 50), 1 / 50);
});

test('estimateSize est proportionnelle à la durée conservée', () => {
    assert.equal(estimateSize(1000, 100, 25), 250);
    assert.equal(estimateSize(1000, 0, 25), 0);
    assert.equal(estimateSize(1000, 100, 500), 1000);
});

test('tous les messages de l\'écran Couper ont une traduction EN et FR', () => {
    const keys = Object.keys(MESSAGES).filter((k) => k.startsWith('cut.') || k === 'nav.cut' || k === 'nav.new');
    assert.ok(keys.length > 40);
    for (const key of keys) {
        assert.ok(MESSAGES[key].en && MESSAGES[key].fr, key);
    }
});
