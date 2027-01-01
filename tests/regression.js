// SPDX-License-Identifier: GPL-2.0-or-later
// Run with gjs -m tests/regression.js. No desktop or theme is required.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GdkPixbuf from 'gi://GdkPixbuf';
import {analyze, render, clearMask} from '../render.js';
import {measure} from '../outline.js';
import {themeDiameter, options} from '../options.js';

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
const rules = options({
    get_string: () => 'auto',
    get_boolean: key => key === 'auto-size',
    get_value: () => ({deepUnpack: () => ({'test.desktop': 'keep'})}),
});
check(rules.diameter === 0 && rules.overrides['test.desktop'] === 'keep', 'per-app rule');
check(!render(shield, {mode: rules.overrides['test.desktop']}), 'skip this app');
check(!render(output, {mode: 'auto'}), 'preserve existing circles');
clearMask();

print(checks + ' checks passed');
