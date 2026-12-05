'use strict';
// Verifies that meet/js/sound-definitions.mjs preserves the original Munetios Meet · Ganetios Glass Audio pack.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const originalHtml = fs.readFileSync(path.join(__dirname, 'sound-reference', 'munetios-meet-ganetios-glass-audio.html'), 'utf8');
const definitionsPath = path.join(__dirname, '..', 'meet', 'js', 'sound-definitions.mjs');
const definitionsText = fs.readFileSync(definitionsPath, 'utf8');
const squash = text => text.replace(/\s+/g, '');
const between = (text, start, end) => {
    const a = text.indexOf(start);
    const b = text.indexOf(end, a + start.length);
    assert.ok(a >= 0 && b > a, `missing section ${start} … ${end}`);
    return text.slice(a, b);
};

// Parses every playX() function of the original into its list of note calls.
function originalCalls() {
    const out = {};
    const pattern = /async function (play\w+)\(\) \{([\s\S]*?)\n {6}\}/g;
    let match;
    while ((match = pattern.exec(originalHtml))) {
        out[match[1]] = [...match[2].matchAll(/(glassPing|warmPing|glassShimmer|softNoiseSweep|warningBuzz)\(([^)]*)\);/g)].map(call => ({
            fn: call[1],
            args: call[2].split(',').map(arg => {
                const value = arg.trim();
                if (value === 'now') return 0;
                const offset = /^now \+ ([\d.]+)$/.exec(value);
                if (offset) return Number(offset[1]);
                if (/^-?[\d.]+$/.test(value)) return Number(value);
                return JSON.parse(value);
            }),
        }));
    }
    return out;
}

test('the processing graph matches the original exactly', () => {
    const original = between(originalHtml, 'const limiter', 'async function unlockAudio');
    const ours = between(definitionsText, 'const limiter', 'const graph = [');
    assert.equal(squash(ours), squash(original));
});

test('the synthesizers, noise sweep, and warning buzz match the original exactly', () => {
    const original = between(originalHtml, 'function createGlassSynth', 'async function playMicStart');
    const ours = between(definitionsText, 'function createGlassSynth', 'return {');
    assert.equal(squash(ours), squash(original));
});

test('every original sound keeps its notes, timings, durations, and volumes', async () => {
    const { ORIGINAL, ORIGINAL_EXTRA, ORIGINAL_FUNCTION, ADDITIONAL } = await import('../meet/js/sound-definitions.mjs');
    const reference = originalCalls();
    assert.equal(Object.keys(ORIGINAL).length, 21, 'all 21 original sounds are defined');
    const checked = [];
    for (const [id, fnName] of Object.entries(ORIGINAL_FUNCTION)) {
        const definition = ORIGINAL[id] || ORIGINAL_EXTRA[id];
        assert.ok(definition, `${id} is defined`);
        assert.ok(reference[fnName], `${fnName} exists in the original`);
        const calls = [];
        const kit = Object.fromEntries(['glassPing', 'warmPing', 'glassShimmer', 'softNoiseSweep', 'warningBuzz'].map(fn => [fn, (...args) => calls.push({ fn, args })]));
        definition(0, kit);
        const round = list => list.map(c => ({ fn: c.fn, args: c.args.map(a => (typeof a === 'number' ? Math.round(a * 1e6) / 1e6 : a)) }));
        assert.deepEqual(round(calls), round(reference[fnName]), `${fnName} is unchanged`);
        checked.push(fnName);
    }
    assert.equal(checked.length, 26);
    for (const name of Object.keys(ADDITIONAL)) assert.ok(!(name in ORIGINAL), `${name} doesn't replace an original sound`);
});

test('Tone.js 14.8.49 is self-hosted', () => {
    const tone = fs.readFileSync(path.join(__dirname, '..', 'tone.js'), 'utf8');
    assert.ok(tone.includes('"14.8.49"'));
});
