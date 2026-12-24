// SPDX-License-Identifier: GPL-2.0-or-later
// Run with gjs -m tests/regression.js. No desktop or theme is required.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GdkPixbuf from 'gi://GdkPixbuf';
import {analyze, round, clearMask} from '../render.js';
import {measure} from '../outline.js';
import {compose} from '../pipeline.js';
import {tint} from '../accent/tint.js';
import {IconQueue} from '../queue.js';
import {themeDiameter, options as shapeOptions} from '../options.js';
import {readAccent, options as paintOptions} from '../accent/options.js';

function render(source, config = {}) {
    return compose(source, config, round, tint);
}

function options(settings, system) {
    return {...shapeOptions(settings), ...paintOptions(settings, system)};
}

let checks = 0;
function check(test, label) {
    if (!test)
        throw new Error(label);
    checks++;
}

function fixture(w, h, sample) {
    const bytes = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const u = (x + 0.5) * 2 / w - 1;
            const v = (y + 0.5) * 2 / h - 1;
            bytes.set(sample(u, v, Math.hypot(u, v)), (y * w + x) * 4);
        }
    }
    return GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(bytes),
        GdkPixbuf.Colorspace.RGB, true, 8, w, h, 4 * w);
}

function decode(icon) {
    return GdkPixbuf.Pixbuf.new_from_stream(
        Gio.MemoryInputStream.new_from_bytes(icon.get_bytes()), null);
}

const empty = [0, 0, 0, 0], ink = [10, 30, 80, 255], white = [255, 255, 255, 255];
const gradient = (x, y) => x < -0.65 && y < -0.65 && x > -0.86 && y > -0.86
    ? white : [100 + 75 * x, 140 + 60 * y, 205, 255];
for (const n of [16, 20, 24, 32, 48, 64, 80, 128, 256, 512]) {
    const circle = fixture(n, n, (x, y, r) => r < 0.86 ? ink : empty);
    check(!analyze(circle), 'circle ' + n);
    check(!analyze(fixture(n, n, (x, y, r) => r < 0.84 && r > 0.54 ? ink : empty)), 'ring ' + n);
    check(!analyze(fixture(n, n, (x, y, r) =>
        r < 0.84 || Math.hypot(x - 0.65, y - 0.65) < 0.31 ? ink : empty)), 'badge ' + n);
    check(!!analyze(circle, {mode: 'fit', force: true}), 'override ' + n);
    check(analyze(fixture(n, n, () => ink))?.action === 'extend', 'square ' + n);
    check(analyze(fixture(n, n, (x, y) => Math.abs(x) + Math.abs(y) < 1 ? ink : empty))
        ?.action === 'fit', 'diamond ' + n);
    check(!render(fixture(n, n, () => empty)), 'transparent ' + n);
    check(!!render(fixture(n, n, () => [24, 60, 90, 84])), 'low opacity ' + n);
}
const tile = fixture(128, 128, gradient);
const plan = analyze(tile);
check(plan?.action === 'extend' && plan.fit > 45, 'protect small corner mark on gradient');
const output = decode(render(tile));
const pixels = output.get_pixels();
let bright = 0;
for (let k = 0; k < pixels.length; k += 4) {
    if (pixels[k] > 240 && pixels[k + 3] > 240)
        bright++;
}
check(bright > 16, 'corner mark still present');
check(pixels[(80 * 160 + 144) * 4] - pixels[(80 * 160 + 16) * 4] > 100, 'gradient continues');
check(!render(tile, {mode: 'keep'}), 'keep');
check(!analyze(output), 'idempotence');
check(themeDiameter([]) === 0.85, 'missing samples');
check(themeDiameter([NaN, 0.1, 0.8, 0.81, 0.82, 1, 2]) === 0.82, 'outliers');
const shield = fixture(80, 80, (x, y, r) => r < 0.5 || Math.abs(y) < 0.15 ? ink : empty);
for (const source of [tile, shield, fixture(128, 64, () => ink), fixture(64, 128, () => white)]) {
    for (const size of [96, 160, 256, 384]) {
        for (const diameter of [0.7, 0.85, 1]) {
            for (const mode of ['auto', 'fit', 'crop']) {
                const out = decode(render(source, {size, diameter, mode, force: true}));
                check(out.width === size && out.height === size, 'dimensions');
                check(out.get_pixels()[3] === 0, 'corner alpha');
                check(Math.abs(measure(out) - diameter) < 0.026, 'diameter');
            }
        }
    }
}
// Fake settings keep these tests independent of the user's desktop.
const plates = new Set();
const fakeSystem = (color, scheme) => ({
    settings_schema: {has_key: key => key === 'color-scheme'},
    get_string: key => key === 'accent-color' ? color : scheme,
});
const originalTile = render(tile);
for (const name of ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'slate']) {
    const accent = readAccent(fakeSystem(name, 'default'));
    const night = readAccent(fakeSystem(name, 'prefer-dark'));
    const day = decode(render(shield, {accent})).get_pixels();
    const dark = decode(render(shield, {accent: night})).get_pixels();
    const edge = (22 * 160 + 80) * 4;
    const center = (80 * 160 + 80) * 4;
    const background = day.slice(edge, edge + 3).join();
    plates.add(background);
    check(day[edge + 3] === 255 && background !== dark.slice(edge, edge + 3).join(), 'scheme ' + name);
    check(Math.abs(day[center] - day[edge]) + Math.abs(day[center+1] - day[edge+1]) > 100, 'distinct single-tone mark ' + name);
    check(originalTile.equal(render(tile, {accent})), 'preserve gradient ' + name);
    check(!render(output, {accent}), 'preserve circle ' + name);
}
check(plates.size === 9, 'distinct accent colors');
check(readAccent(null) === null, 'older system');
check(readAccent(fakeSystem('unknown', 'default')) === null, 'unknown color');
check(render(shield, {accent: null}).equal(render(shield)), 'untinted fallback');
// The two switches must be independent even when only circles are tinted.
const system = fakeSystem('pink', 'default');
const circleAccent = readAccent(system);
const native = fixture(96, 96, (x, y, r) => r > 0.9 ? empty : r < 0.32 ? white :
    [32 + y * 20, 122 + y * 20, 203 + y * 20, r > 0.87 ? 155 : 255]);
const before = native.get_pixels().slice();
const originalShield = render(shield);
for (const platesOn of [false, true]) {
    for (const circlesOn of [false, true]) {
        const settings = {
            get_boolean: key => ({'follow-accent': platesOn, 'tint-circles': circlesOn, 'auto-size': false})[key],
            get_string: () => 'auto',
            get_int: () => 85,
            get_strv: () => [], get_value: () => ({deepUnpack: () => ({})}),
        };
        const config = options(settings, system);
        check(!!render(native, config) === circlesOn, 'circle switch');
        check(!originalShield.equal(render(shield, config)) === platesOn, 'plate switch');
        check(originalTile.equal(render(tile, config)), 'own gradient');
        check(!render(native, options(settings, null)), 'no system accent');
    }
}
check(!render(native, {mode: 'keep', circleAccent}), 'explicit keep wins');
check(analyze(native, {mode: 'fit', force: true, circleAccent}).action === 'fit', 'explicit fit wins');
check(!render(native, {circleAccent, protectFamily: true}), 'suite keeps original icon');
const tinted = decode(render(native, {circleAccent}));
const after = tinted.get_pixels();
const offset = (x, y) => (y * 96 + x) * 4;
const rgbAt = (buf, x, y) => buf.slice(offset(x, y), offset(x, y) + 3);
check(tinted.width === 96 && tinted.height === 96, 'circle size');
check(after.every((v, i) => i % 4 !== 3 || v === before[i]), 'circle alpha');
const unchanged = native.get_pixels();
check(before.every((v, i) => v === unchanged[i]), 'source remains intact');
check(rgbAt(after, 48, 48).join() === '255,255,255', 'white mark');
check(after[offset(48, 15)] > after[offset(48, 15) + 2], 'pink field');
check(after[offset(48, 15)] < after[offset(48, 80)], 'shading direction');
const paper = fixture(96, 96, (x, y, r) => r > 0.9 ? empty : r < 0.3 ? ink : white);
const paperPixels = decode(render(paper, {circleAccent})).get_pixels();
check(Math.max(...rgbAt(paperPixels, 48, 48)) < 140, 'dark mark');
check(Math.min(...rgbAt(paperPixels, 48, 15)) > 190, 'light field');
const split = fixture(96, 96, (x, y, r) => r > 0.9 ? empty :
    x < 0 ? [0, 190, 35, 255] : [230, 20, 24, 255]);
const splitIcon = render(split, {circleAccent});
const mixed = (splitIcon ? decode(splitIcon) : split).get_pixels();
const [red, green] = rgbAt(mixed, 24, 48);
check(red === 0 && green === 190, 'opposite hue retains chroma');
check(mixed[offset(72, 48)] > mixed[offset(72, 48) + 1], 'color regions stay distinct');
const circleColors = new Set();
for (const name of ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'slate']) {
    const icon = render(native, {circleAccent: readAccent(fakeSystem(name, 'default'))});
    circleColors.add(rgbAt(decode(icon).get_pixels(), 48, 15).join());
}
check(circleColors.size === 9, 'nine circle colors');

// Old saved percentages must not affect either independent switch.
const switches = options({
    get_boolean: key => key !== 'auto-size',
    get_string: () => 'auto',
    get_int: key => {
        if (key !== 'diameter')
            throw new Error('Unexpected numeric preference ' + key);
        return 85;
    },
    get_strv: () => [], get_value: () => ({deepUnpack: () => ({})}),
}, system);
check(render(native, switches).equal(render(native, {circleAccent})), 'circle palette');
check(render(shield, switches).equal(render(shield, {accent: circleAccent})), 'plate palette');
// A white symbol over a uniform dark plate should become an accent
// glyph on a light plate. The edge must stay visible for every hue.
const glyph = fixture(96, 96, (x, y, r) =>
    r > .9 ? empty : r < .38 ? white : [42, 42, 42, 255]);
const level = ([r,g,b]) => .2126 * r + .7152 * g + .0722 * b;
for (const color of ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'slate']) {
    for (const scheme of ['default', 'prefer-dark']) {
        const tint = readAccent(fakeSystem(color, scheme));
        const result = decode(render(glyph, {circleAccent: tint})).get_pixels();
        const surface = level(rgbAt(result, 48, 15));
        const symbol = level(rgbAt(result, 48, 48));
        check(surface > 210 && surface - symbol > 90, 'light plate with legible mark ' + color);
        check(result[offset(0, 0) + 3] === 0, 'no opaque corners ' + color);
    }
}
// Both stages must be useful independently and in combination.
const both = {accent: circleAccent, circleAccent};
const sharp = fixture(73, 55, (x, y) => Math.abs(x) > .8 && y < 0 ? empty : ink);
const solo = decode(compose(sharp, both, null, tint));
check(solo.width === 73 && solo.height === 55, 'paint only preserves dimensions');
const sharpPixels = sharp.get_pixels();
check(solo.get_pixels().every((v, i) => i % 4 !== 3 || v === sharpPixels[i]), 'paint only keeps alpha');
check(!compose(native, {accent: circleAccent}, null, tint), 'paint only respects circle toggle');
check(!compose(sharp, {circleAccent}, null, tint), 'paint only respects non-round toggle');
check(!compose(native, both, round, null), 'shape only leaves circles unchanged');
check(compose(sharp, both, round, null).equal(render(sharp)), 'shape alone ignores accent');
check(!compose(sharp, both, round, tint).equal(render(sharp)), 'two stages');
check(!compose(sharp, {...both, mode: 'keep'}, round, tint), 'per-app keep');
clearMask();

function drain(condition) {
    const loop = new GLib.MainLoop(null, false);
    const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
        loop.quit();
        return GLib.SOURCE_REMOVE;
    });
    const poll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2, () => {
        if (condition())
            loop.quit();
        return GLib.SOURCE_CONTINUE;
    });
    loop.run();
    GLib.Source.remove(poll);
    if (!condition())
        throw new Error('queue stalled');
    GLib.Source.remove(timer);
}

const calls = [], results = [];
let late, token;
const queue = new IconQueue((id, cancel, done) => {
    calls.push(id);
    if (id === 'hang') {
        late = done;
        token = cancel;
    } else if (id === 'throw') {
        throw new Error('simulated decode failure');
    } else {
        done(id);
    }
}, (target, result) => {
    if (target === 'destroyed')
        throw new Error('simulated widget destruction');
    results.push([target, result]);
}, {limit: 2, timeout: 30});
for (let i = 0; i < 100; i++)
    queue.add('shared', 'shared', i);
queue.remove('shared', 49);
queue.add('gone', 'gone', 'x');
queue.remove('gone', 'x');
queue.add('throw', 'throw', 'failed');
queue.add('hang', 'hang', 'timed out');
queue.add('good', 'good', 'destroyed');
queue.add('good', 'good', 'last');
drain(() => results.at(-1)?.[0] === 'last');
check(calls.join() === 'shared,throw,hang,good', 'dedup and pruning');
check(results.length === 102 && !results.some(([target]) => target === 49), 'fan-out');
check(token.is_cancelled(), 'timeout cancellation');
late('stale');
check(results.at(-1)[0] === 'last', 'late callback');
queue.add('shared', 'shared', 'cached');
check(results.at(-1)[0] === 'cached', 'cache hit');
queue.add('new', 'new', 'evict');
drain(() => results.at(-1)[0] === 'evict');
queue.add('good', 'good', 'again');
drain(() => results.at(-1)[0] === 'again');
check(calls.filter(id => id === 'good').length === 2, 'LRU eviction');
queue.add('hang', 'hang', 'shutdown');
drain(() => !token.is_cancelled());
queue.dispose();
late('stale');
check(token.is_cancelled() && results.at(-1)[0] === 'again', 'teardown');
let loads = 0, deliveries = 0;
const limited = new IconQueue((id, cancel, finish) => {
    loads++;
    finish(Gio.BytesIcon.new(new GLib.Bytes(new Uint8Array(128))));
}, () => deliveries++, {byteLimit: 64});
for (let i = 1; i <= 2; i++) {
    limited.add('large', 'large', i);
    drain(() => deliveries === i);
}
check(loads === 2, 'oversized icons are delivered but never retained');
limited.dispose();
print(checks + ' checks passed');
