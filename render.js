// SPDX-License-Identifier: GPL-2.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Measure the outer silhouette, ignoring shadows and interior cutouts.
export function measure(src) {
    const {width: w, height: h} = src;
    if (!src.has_alpha)
        return 1;
    const data = src.get_pixels(), stride = src.get_rowstride();
    let l = w, t = h, r = -1, b = -1;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (data[y * stride + x * 4 + 3] < 160)
                continue;
            l = Math.min(l, x);
            r = Math.max(r, x);
            t = Math.min(t, y);
            b = Math.max(b, y);
        }
    }
    return Math.max(r - l + 1, b - t + 1) / Math.max(w, h);
}

// Analyse a bounded thumbnail. Composite from the original for HiDPI.
export function render(original, {mode = 'auto', diameter = 0.85, size = 160,
    force = false} = {}) {
    if (mode === 'keep')
        return null;
    const ratio = Math.min(1, 128 / Math.max(original.width, original.height));
    const src = ratio === 1 ? original : original.scale_simple(
        Math.max(1, Math.round(original.width * ratio)),
        Math.max(1, Math.round(original.height * ratio)), GdkPixbuf.InterpType.BILINEAR);
    const {width: w, height: h} = src;
    const data = src.get_pixels();
    const stride = src.get_rowstride();
    const channels = src.get_n_channels();
    const visible = (x, y) => channels === 3 ||
        data[y * stride + x * channels + 3] >= 128;
    let left = w, right = -1, top = h, bottom = -1;
    let r = 0, g = 0, b = 0, count = 0;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (!visible(x, y))
                continue;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
            const i = y * stride + x * channels;
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
            count++;
        }
    }
    if (!count)
        return null;

    const cx = (left + right + 1) / 2;
    const cy = (top + bottom + 1) / 2;
    const radius = Math.max(right - left + 1, bottom - top + 1) / 2;
    const sectors = new Float32Array(64);
    let farthest = 0;
    for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) {
            if (!visible(x, y))
                continue;
            const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
            const dist = Math.sqrt(dx * dx + dy * dy);
            farthest = Math.max(farthest, dist);
            if (dist >= radius * 0.8) {
                const sector = Math.floor(32 * Math.atan2(dy, dx) / Math.PI + 32) % 64;
                sectors[sector] = Math.max(sectors[sector], dist);
            }
        }
    }
    const tolerance = Math.max(1.2, radius * 0.05);
    if (!force && src.has_alpha && farthest <= radius + tolerance &&
        sectors.filter(d => Math.abs(d - radius) <= tolerance).length >= 61)
        return null;

    // Find the dominant radius. A smaller badge or protruding brush can
    // disturb the bounding box, so also measure from the canvas centre.
    const radii = new Float32Array(64);
    const width = right - left + 1, height = bottom - top + 1;
    const half = Math.min(width, height) / 2;
    const rim = [];
    let inside = 0;
    for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) {
            if (!visible(x, y))
                continue;
            const dx = x + 0.5 - w / 2, dy = y + 0.5 - h / 2;
            const d2 = dx * dx + dy * dy;
            if (d2 > radius * radius * 0.5) {
                const k = Math.floor(32 * Math.atan2(dy, dx) / Math.PI + 32) % 64;
                radii[k] = Math.max(radii[k], Math.sqrt(d2));
            }
            const u = Math.abs(x + 0.5 - cx) / half;
            const v = Math.abs(y + 0.5 - cy) / half;
            if (u * u + v * v <= 1)
                inside++;
            // Sample the four sides, avoiding shadows and rounded corners.
            if (Math.max(u, v) > 0.87 && Math.max(u, v) < 0.95 && Math.min(u, v) < 0.58) {
                const i = y * stride + x * channels;
                rim.push([data[i], data[i + 1], data[i + 2]]);
            }
        }
    }
    const median = radii.slice().sort()[32];
    if (!force && src.has_alpha && median > 0 &&
        radii.filter(d => d < median * 0.86).length <= 2 &&
        radii.filter(d => Math.abs(d - median) < tolerance).length >= 46)
        return null;

    let tile = mode === 'auto' && half / radius > 0.84 && count / (width * height) > 0.87 &&
        inside > Math.PI * half * half * 0.972;
    const color = [0, 1, 2].map(k =>
        rim.map(pixel => pixel[k]).sort((a, b) => a - b)[Math.floor(rim.length / 2)] ?? 0);
    const matches = (a, b, c, threshold) => Math.max(Math.abs(a - color[0]),
        Math.abs(b - color[1]), Math.abs(c - color[2])) <= threshold;
    const flat = tile && rim.length > 0 &&
        rim.filter(p => matches(...p, 24)).length > 0.76 * rim.length;
    if (tile && !flat && cornerDetail(src, cx, cy, half))
        tile = false;
    // For a uniform tile, fit its foreground to the disc. Use a percentile
    // to ignore a few stray pixels from compression and corner shadows.
    let fit = half * 0.975;
    if (flat) {
        const distances = new Uint32Array(Math.ceil(half * 1.5) + 1);
        let total = 0;
        for (let y = top; y <= bottom; y++) {
            for (let x = left; x <= right; x++) {
                const i = y * stride + x * channels;
                const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
                if (d < half * 1.5 && visible(x, y) &&
                    !matches(data[i], data[i + 1], data[i + 2], 50)) {
                    distances[Math.round(d)]++;
                    total++;
                }
            }
        }
        if (total > 0.01 * count) {
            let extent = 0, remaining = total * 0.997;
            while (remaining > distances[extent])
                remaining -= distances[extent++];
            fit = Math.max(half * 0.98, Math.min(half * 1.48, extent / 0.83));
        }
    }

    const outer = size * diameter / 2;
    const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / count > 201;
    const tint = value => Math.round((light ? 32 : 219) + value / count * 0.14);
    const [red, green, blue] = flat ? color : [tint(r), tint(g), tint(b)];
    const dst = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, size, size);
    dst.fill((red * 0x1000000 + green * 0x10000 + blue * 256 + 255) >>> 0);
    const scale = mode === 'crop' ? outer / (half * 0.98) :
        tile ? outer / fit : outer * 0.91 / Math.max(farthest + 0.71, 1);
    const ox = Math.round(size / 2 - cx * scale);
    const oy = Math.round(size / 2 - cy * scale);
    const x0 = Math.max(0, ox), y0 = Math.max(0, oy);
    original.composite(dst, x0, y0, Math.min(size, ox + Math.round(w * scale)) - x0,
        Math.min(size, oy + Math.round(h * scale)) - y0, ox, oy,
        scale * w / original.width, scale * h / original.height,
        GdkPixbuf.InterpType.BILINEAR, 255);
    const result = dst.get_pixels();
    const mask = circleMask(size, outer);
    for (let i = 0; i < mask.length; i++)
        result[4 * i + 3] = mask[i];
    const output = GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(result),
        GdkPixbuf.Colorspace.RGB, true, 8, size, size, size * 4);
    const [, png] = output.save_to_bufferv('png', ['compression'], ['2']);
    return Gio.BytesIcon.new(new GLib.Bytes(png));
}

// Limit the mask cache to one size so theme changes release old buffers.
let cachedMask = null;

export function clearMask() {
    cachedMask = null;
}

function circleMask(size, outer) {
    if (cachedMask?.size === size && cachedMask.outer === outer)
        return cachedMask.alpha;
    const alpha = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
            alpha[y * size + x] = Math.round(255 * Math.max(0, Math.min(1, outer + 0.5 - d)));
        }
    }
    cachedMask = {size, outer, alpha};
    return alpha;
}

// Sparse high-contrast features near corners often contain a terminal
// prompt, calendar tabs or text. Do not cut those off. In photographs
// local variation is widespread, so use a centred crop instead.
function cornerDetail(src, cx, cy, half) {
    const data = src.get_pixels(), row = src.get_rowstride(), n = src.get_n_channels();
    const step = Math.max(1, Math.round(half / 24));
    let detail = 0, varied = 0, total = 0;
    for (let y = step; y < src.height - step; y++) {
        for (let x = step; x < src.width - step; x++) {
            const i = y * row + x * n;
            const d = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / (half * half);
            if (d > 1.82 || (n === 4 && data[i + 3] < 235))
                continue;
            total++;
            let dx = 0, dy = 0;
            for (let k = i; k < i + 3; k++) {
                dx = Math.max(dx, Math.abs(data[k - step * n] - data[k + step * n]));
                dy = Math.max(dy, Math.abs(data[k - step * row] - data[k + step * row]));
            }
            if (dx + dy > 24)
                varied++;
            if (d < 0.85 || (n === 4 && (data[i - step * n + 3] < 235 ||
                data[i + step * n + 3] < 235 || data[i - step * row + 3] < 235 ||
                data[i + step * row + 3] < 235)))
                continue;
            if (Math.max(dx, dy) > 80 && Math.min(dx, dy) > 30)
                detail++;
        }
    }
    return varied < total * 0.65 && detail > total * 0.001;
}
