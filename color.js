// SPDX-License-Identifier: GPL-2.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';

const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const tone = (r, g, b) => (54 * r + 183 * g + 19 * b) >> 8;
const linear = Array.from({length: 256}, (_, i) => {
    const c = i / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const luminance = (r, g, b) => 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];

// Select the plate against the distribution of edge brightness, not just
// an average color. Penalize colors that hide even a small part of a logo.
export function backplate(a, accent) {
    const [r, g, b] = a.mean;
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 171;
    const base = a.mean.map(c => Math.round((light ? 28 : 219) + c * 0.14));
    if (!accent)
        return base;
    const {points, data, row, n} = a;
    const edges = [];
    for (let i = 0; i < points.length; i += 2) {
        const p = Math.floor(points[i + 1]) * row + Math.floor(points[i]) * n;
        edges.push(luminance(data[p], data[p + 1], data[p + 2]));
    }
    let best, score = -Infinity;
    for (const dark of [false, true]) {
        for (const amount of [0.24, 0.4, 0.58, 0.75]) {
            const rgb = accent.rgb.map(c => Math.round(c * amount + (dark ? 9 : 255) * (1 - amount)));
            const y = luminance(...rgb);
            let sum = 0;
            for (const e of edges) {
                const ratio = (Math.max(e, y) + 0.05) / (Math.min(e, y) + 0.05);
                sum += Math.min(4.5, ratio) - 2 * Math.max(0, 2 - ratio);
            }
            const value = sum / edges.length + (accent.dark === dark ? 0.35 : 0) -
                Math.abs(amount - (accent.dark ? 0.58 : 0.40)) * 0.7;
            if (value > score) {
                best = rgb;
                score = value;
            }
        }
    }
    // Choose the adaptive endpoint once so the slider never switches
    // between light and dark candidates as its value changes.
    const strength = accent.strength ?? 1;
    return base.map((c, i) => Math.round(c + (best[i] - c) * strength));
}

// Estimate the outer field from an annulus. A badge or a highlight may
// cover part of it, so use channel medians and measure their support.
function field(a) {
    const {data, row, cx, cy, radius, w, h, threshold} = a;
    const offsets = [];
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * row + x * 4;
            if (data[i + 3] < threshold)
                continue;
            const d2 = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / (radius * radius);
            if (d2 >= 0.62 && d2 <= 0.92)
                offsets.push(i);
        }
    }
    if (!offsets.length)
        return null;
    const rgb = [0, 1, 2].map(k => {
        const channel = Uint8Array.from(offsets, i => data[i + k]);
        return channel.sort()[channel.length >> 1];
    });
    const [r, g, b] = rgb;
    const distance = i => Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - g),
        Math.abs(data[i + 2] - b));
    const support = offsets.filter(i => distance(i) <= 46).length / offsets.length;
    if (support < 0.70)
        return null;

    let lighter = 0, darker = 0;
    const level = tone(r, g, b);
    for (let p = 0; p < w * h; p++) {
        const i = Math.floor(p / w) * row + (p % w) * 4;
        if (data[i + 3] < threshold || distance(i) < 62)
            continue;
        const delta = tone(data[i], data[i + 1], data[i + 2]) - level;
        if (delta > 42)
            lighter++;
        if (delta < -42)
            darker++;
    }
    return {rgb, level, lighter, darker};
}

// A 256-entry ramp preserves shading without expensive per-pixel color
// conversions. Shift the field away from the mark when it needs contrast.
function ramp(accent, model) {
    const mid = tone(...accent.rgb);
    let target = mid + (accent.dark ? -9 : 5);
    if (model) {
        const {level, lighter, darker} = model;
        target = (target + level) * 0.5;
        if (lighter > darker * 1.5)
            target = Math.min(136, target);
        if (darker > lighter * 1.5)
            target = Math.max(165, target);
        // Keep light paper and dark faces close to their original tone.
        // Faint details like clock hands would otherwise blend into the field.
        if (level > 200 && darker)
            target = Math.max(target, level - (accent.dark ? 26 : 16));
        if (level < 55 && lighter)
            target = Math.min(target, level + (accent.dark ? 26 : 36));
        if (lighter + darker === 0)
            target = mid + (accent.dark ? 18 : -5);
    }
    const table = new Uint8ClampedArray(256 * 3);
    for (let v = 0; v < 256; v++) {
        const y = model ? clamp(target + (v - model.level) * 0.9, 10, 246) :
            clamp(v * 0.94 + (accent.dark ? 1 : 9), 0, 255);
        for (let k = 0; k < 3; k++) {
            const c = accent.rgb[k];
            table[3 * v + k] = y < mid ? c * y / mid :
                c + (255 - c) * (y - mid) / (255 - mid);
        }
    }
    return table;
}

// Keep the original canvas, alpha and exact pixel positions, including any
// artwork that extends beyond the circle. Never mutate the source pixbuf.
export function tintCircle(src, a, accent) {
    const amount = accent.strength ?? 1;
    const model = field(a);
    const table = ramp(accent, model);
    const bytes = src.get_pixels().slice();
    const row = src.get_rowstride();
    const {width, height} = src;
    const [ar, ag, ab] = accent.rgb;
    const [br, bg, bb] = model?.rgb ?? [0, 0, 0];
    for (let y = 0; y < height; y++) {
        const end = y * row + width * 4;
        for (let i = y * row; i < end; i += 4) {
            if (bytes[i + 3] === 0)
                continue;
            const r = bytes[i], g = bytes[i + 1], b = bytes[i + 2];
            const level = tone(r, g, b);
            let mix;
            if (model) {
                // Feather antialiased edges rather than replacing a binary mask.
                const d = Math.max(Math.abs(r - br), Math.abs(g - bg), Math.abs(b - bb));
                mix = clamp((106 - d) / 64, 0, 1);
            } else {
                // Multi-color artwork: retain hue separation, black and white.
                // Opposing hues turn gray when mixed. Reduce the strength
                // smoothly as the source and accent diverge in chroma.
                const alignment = (r - g) * (ar - ag) + (g - b) * (ag - ab) + (b - r) * (ab - ar);
                const strength = 0.58 + clamp(alignment / 90000, -0.29, 0);
                mix = strength * Math.min(1, level / 38, (255 - level) / 38);
            }
            mix *= amount;
            if (!mix)
                continue;
            const j = 3 * level;
            bytes[i] = Math.round(r + mix * (table[j] - r));
            bytes[i + 1] = Math.round(g + mix * (table[j + 1] - g));
            bytes[i + 2] = Math.round(b + mix * (table[j + 2] - b));
        }
    }
    return GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(bytes), GdkPixbuf.Colorspace.RGB,
        true, 8, width, height, row);
}
