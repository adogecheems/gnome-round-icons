// SPDX-License-Identifier: GPL-2.0-or-later
// Pure GJS fixtures, no desktop session or theme required.
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {analyze, clearMask, render, renderAsync} from '../render.js';
import {measure, outline} from '../outline.js';

let checks = 0;
function check(ok, message) {
    if (!ok)
        throw new Error(message);
    checks++;
}

function fixture(w, h, alpha = () => 255, padding = 0) {
    const row = 4 * w + padding;
    const bytes = new Uint8Array(row * h).fill(255);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++)
            bytes.set([21, 34, 89, alpha(x, y)], y * row + 4 * x);
    }
    return GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(bytes),
        GdkPixbuf.Colorspace.RGB, true, 8, w, h, row);
}

function pixels(icon) {
    return GdkPixbuf.Pixbuf.new_from_stream(
        Gio.MemoryInputStream.new_from_bytes(icon.get_bytes()), null).get_pixels();
}

// Pixels sharing storage with another image must not affect opacity.
const plain = fixture(19, 13, () => 80);
const parent = fixture(42, 19, (x, y) => x >= 5 && x < 24 && y >= 3 && y < 16 ? 80 : 255);
for (const image of [parent.new_subpixbuf(5, 3, 19, 13), fixture(19, 13, () => 80, 7)]) {
    check(outline(image)?.peak === 80, 'Padding changed alpha threshold');
    check(measure(image) === measure(plain), 'Padding changed shape measurement');
    check(render(image)?.equal(render(plain)), 'Padding changed rendered icon');
}
check(!outline(fixture(11, 11, () => 10, 8)), 'Nearly transparent padding fixture');

for (const size of [6, 8, 9, 11, 16, 19, 20, 21, 22, 24, 26, 28, 31, 32]) {
    check(!!analyze(fixture(size, size)), 'Solid square treated as circular at ' + size);
    for (const diameter of [.7, .85, .9, 1]) {
        const radius = size * diameter / 2;
        const circle = fixture(size, size, (x, y) =>
            Math.hypot(x + .5 - size / 2, y + .5 - size / 2) <= radius ? 255 : 0);
        check(!analyze(circle), 'Small circle modified at ' + [size, diameter]);
    }
}

for (const [w, h] of [[1, 4096], [4096, 1], [1024, 3], [3, 1024]]) {
    const image = fixture(w, h);
    for (const size of [8, 16]) {
        const data = pixels(render(image, {size}));
        check(data.some((v, i) => i % 4 === 0 && v < 80 && data[i + 3] > 220),
            'Narrow artwork lost at ' + [w, h, size]);
    }
}

const tile = fixture(79, 79);
const cancelled = new Gio.Cancellable();
let late = false;
renderAsync(tile, {size: 32}, cancelled, () => late = true);
cancelled.cancel();
renderAsync(tile, {mode: 'keep'}, cancelled, () => late = true);
for (const size of [8, 17, 64, 91, 256, 511, 512]) {
    const options = {size, diameter: .83};
    const icon = render(tile, options);
    const data = pixels(icon);
    const alpha = data.every((v, i) => {
        if (i % 4 !== 3)
            return true;
        const x = (i >> 2) % size, y = Math.floor(i / 4 / size);
        const d = Math.hypot(x + .5 - size / 2, y + .5 - size / 2);
        return v === Math.round(255 * Math.max(0, Math.min(1, size * .83 / 2 + .5 - d)));
    });
    check(alpha, 'Asymmetric circle at ' + size);
    const encoded = await new Promise(resolve =>
        renderAsync(tile, options, new Gio.Cancellable(), resolve));
    check(icon.equal(encoded), 'PNG differs after async encoding at ' + size);
}
const unchanged = await new Promise(resolve =>
    renderAsync(tile, {mode: 'keep'}, new Gio.Cancellable(), resolve));
check(unchanged === null, 'Keep mode must skip encoding');
check(!late, 'Cancelled task delivered a result');
clearMask();
print(checks + ' rendering edge checks passed');
