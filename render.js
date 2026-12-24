// SPDX-License-Identifier: GPL-2.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {outline, isRound, encode} from './outline.js';
import {backplate} from './color.js';

const BILINEAR = GdkPixbuf.InterpType.BILINEAR;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Estimate a linear RGB background from robust side medians, then check
// predictions along the rim. Reject busy or discontinuous borders.
function background(a) {
    const {cx, cy, half, data, row, n} = a;
    const sides = [[], [], [], []];
    const rim = [];
    const offset = Math.floor(half * 0.91);
    const span = Math.floor(half * 0.6);
    for (let j = -span; j <= span; j++) {
        for (let side = 0; side < 4; side++) {
            const sign = side % 2 ? 1 : -1;
            const u = side < 2 ? sign * offset : j;
            const v = side < 2 ? j : sign * offset;
            const i = Math.floor(cy + v) * row + Math.floor(cx + u) * n;
            if (n === 4 && data[i + 3] < 220)
                continue;
            sides[side].push(i);
            rim.push(i, u, v);
        }
    }
    if (sides.some(side => side.length < span * 1.45))
        return null;
    const base = [], dx = [], dy = [];
    for (let k = 0; k < 3; k++) {
        const m = sides.map(side => {
            const channel = Uint8Array.from(side, i => data[i + k]);
            return channel.sort()[channel.length >> 1];
        });
        base[k] = (m[0] + m[1] + m[2] + m[3]) / 4;
        dx[k] = (m[1] - m[0]) / (2 * offset);
        dy[k] = (m[3] - m[2]) / (2 * offset);
    }
    let inliers = 0;
    for (let j = 0; j < rim.length; j += 3) {
        let error = 0;
        for (let k = 0; k < 3; k++) {
            const predicted = base[k] + dx[k] * rim[j + 1] + dy[k] * rim[j + 2];
            error = Math.max(error, Math.abs(predicted - data[rim[j] + k]));
        }
        if (error < 25)
            inliers++;
    }
    return inliers >= 0.81 * rim.length / 3 ? {base, dx, dy} : null;
}

// Check the independent outer silhouette, not just the four central strips
// used to estimate a gradient. Distinct device frames, tabs and cast shadows
// often look like a smooth backdrop if only sampled along those strips.
function continuousRim(a, bg) {
    const {data, row, n, cx, cy, radius, points} = a;
    if (![...bg.dx, ...bg.dy].some(v => Math.abs(v) * radius > 4))
        return true;
    let samples = 0, matched = 0;
    for (let j = 0; j < points.length; j += 2) {
        const x = Math.floor(cx + (points[j] - cx) * 0.96);
        const y = Math.floor(cy + (points[j + 1] - cy) * 0.96);
        const i = y * row + x * n;
        if (n === 4 && data[i + 3] < 220)
            continue;
        let error = 0;
        for (let k = 0; k < 3; k++) {
            const predicted = bg.base[k] + bg.dx[k] * (x + 0.5 - cx) + bg.dy[k] * (y + 0.5 - cy);
            error = Math.max(error, Math.abs(data[i + k] - predicted));
        }
        samples++;
        if (error <= 8)
            matched++;
    }
    return samples >= 12 && matched >= samples * 0.55;
}

function tilePlan(a) {
    const {cx, cy, half, data, row, n, left, top, right, bottom} = a;
    if (half < 4 || half / a.radius < 0.86 || a.fill < 0.87 || a.peak < 235)
        return null;
    const bg = background(a);
    if (bg && !continuousRim(a, bg))
        return null;
    const inner2 = (0.94 * half) ** 2;
    const edge2 = (0.9 * half) ** 2;
    let holes = 0, features = 0, variation = 0, corners = 0;
    const distances = new Uint16Array(Math.ceil(a.radius * 1.5) + 2);
    const step = Math.max(1, Math.round(half / 23));
    for (let y = top; y <= bottom; y++) {
        const v = y + 0.5 - cy;
        for (let x = left; x <= right; x++) {
            const u = x + 0.5 - cx, d2 = u * u + v * v;
            const i = row * y + n * x;
            if (n === 4 && data[i + 3] < 220) {
                if (d2 < inner2)
                    holes++;
                continue;
            }
            if (bg) {
                let error = 0;
                for (let k = 0; k < 3; k++) {
                    const expected = bg.base[k] + bg.dx[k] * u + bg.dy[k] * v;
                    error = Math.max(error, Math.abs(data[i + k] - expected));
                }
                if (error > 42) {
                    distances[Math.round(Math.sqrt(d2))]++;
                    features++;
                }
            } else if (x >= left + step && x <= right - step &&
                y >= top + step && y <= bottom - step) {
                let dx = 0, dy = 0;
                for (let k = i; k < i + 3; k++) {
                    dx = Math.max(dx, Math.abs(data[k - step * n] - data[k + step * n]));
                    dy = Math.max(dy, Math.abs(data[k - step * row] - data[k + step * row]));
                }
                if (dx + dy > 24)
                    variation++;
                if (d2 > edge2 && Math.max(dx, dy) > 80 && Math.min(dx, dy) > 30 &&
                    (n === 3 || (data[i - step * n + 3] >= 220 && data[i + step * n + 3] >= 220 &&
                     data[i - step * row + 3] >= 220 && data[i + step * row + 3] >= 220)))
                    corners++;
            }
        }
    }
    // Treat holes and sparse corner details conservatively. A photo has
    // frequent transitions throughout the image, not just at its corners.
    // Sparse two-tone designs such as calendars and tabbed folders have
    // no safe continuation beyond the border. Keep their corners intact.
    if (holes > a.count * 0.009 || (!bg && variation < a.count * 0.55 &&
        (corners > a.count * 0.001 || variation < a.count * 0.25)))
        return null;
    let fit = half * 0.97;
    if (bg && features >= 3) {
        let extent = 0, remaining = features - Math.min(3, Math.floor(features * 0.002));
        while (extent < distances.length - 1 && remaining > distances[extent])
            remaining -= distances[extent++];
        fit = clamp((extent + 0.5) / 0.86, half * 0.97, half * 1.65);
    }
    return {fit, bg};
}

export function analyze(source, {mode = 'auto', force = false} = {}) {
    if (mode === 'keep')
        return null;
    const a = outline(source);
    if (!a)
        return null;
    if (!force && isRound(a))
        return null;
    const tile = mode === 'auto' ? tilePlan(a) : null;
    const fit = mode === 'crop' ? a.half * 0.98 : tile?.fit ?? (a.far + 0.71) / 0.91;
    const color = backplate(a);
    return {cx: a.cx, cy: a.cy, w: a.w, h: a.h, fit, color, bg: tile?.bg,
        action: tile?.bg ? 'extend' : tile || mode === 'crop' ? 'crop' : 'fit'};
}

// Only a small underlay is needed for a smooth gradient. Scaling and
// compositing use native pixbuf operations, even for high resolution icons.
function canvas(plan, size, scale) {
    const bg = plan.bg;
    const color = bg ? bg.base.map(Math.round) : plan.color;
    if (!bg || [...bg.dx, ...bg.dy].every(s => Math.abs(s) * plan.fit < 3)) {
        const dst = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, size, size);
        dst.fill((color[0] * 0x1000000 + color[1] * 0x10000 + color[2] * 256 + 255) >>> 0);
        return dst;
    }
    const side = 16;
    const buffer = new Uint8ClampedArray(side * side * 4);
    for (let y = 0; y < side; y++) {
        const v = ((y + 0.5) / side - 0.5) * size / scale;
        for (let x = 0; x < side; x++) {
            const u = ((x + 0.5) / side - 0.5) * size / scale;
            const i = 4 * (y * side + x);
            for (let k = 0; k < 3; k++)
                buffer[i + k] = bg.base[k] + u * bg.dx[k] + v * bg.dy[k];
            buffer[i + 3] = 255;
        }
    }
    return rgba(new Uint8Array(buffer.buffer), side).scale_simple(size, size, BILINEAR);
}

function rgba(bytes, size) {
    return GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(bytes),
        GdkPixbuf.Colorspace.RGB, true, 8, size, size, size * 4);
}

function compose(source, options = {}) {
    const plan = analyze(source, options);
    if (!plan)
        return null;
    const {size = 160, diameter = 0.85} = options;
    if (!Number.isInteger(size) || size < 8 || size > 512 ||
        !Number.isFinite(diameter) || diameter < 0.5 || diameter > 1)
        throw new RangeError('Invalid icon geometry');
    const {cx, cy, w, h, fit} = plan;
    const outer = size * diameter / 2, scale = outer / fit;
    const dst = canvas(plan, size, scale);
    const ox = Math.round(size / 2 - cx * scale), oy = Math.round(size / 2 - cy * scale);
    const x0 = Math.max(0, ox), y0 = Math.max(0, oy);
    // An extremely narrow mark can otherwise round down to zero pixels.
    const width = Math.max(1, w * scale), height = Math.max(1, h * scale);
    source.composite(dst, x0, y0, Math.min(size, ox + Math.round(width)) - x0,
        Math.min(size, oy + Math.round(height)) - y0, ox, oy,
        width / source.width, height / source.height, BILINEAR, 255);
    const result = dst.get_pixels();
    const mask = circleMask(size, outer);
    for (let i = 0; i < mask.length; i++)
        result[4 * i + 3] = mask[i];
    return rgba(result, size);
}

export function render(source, options) {
    const image = compose(source, options);
    return image ? encode(image) : null;
}

// Keep PNG compression off the Shell thread. A cancelled encoder must
// never update an icon or populate the cache for a superseded request.
export function renderAsync(source, options, cancel, finish) {
    if (cancel.is_cancelled())
        return;
    const image = compose(source, options);
    if (!image) {
        finish(null);
        return;
    }
    const stream = Gio.MemoryOutputStream.new_resizable();
    image.save_to_streamv_async(stream, 'png', ['compression'], ['1'], cancel, (_image, task) => {
        let icon;
        try {
            GdkPixbuf.Pixbuf.save_to_stream_finish(task);
            stream.close(null);
            icon = Gio.BytesIcon.new(stream.steal_as_bytes());
        } catch (error) {
            if (!cancel.is_cancelled()) {
                console.debug(`Round Icons: ${error.message}`);
                finish(null, false);
            }
            return;
        }
        if (!cancel.is_cancelled())
            finish(icon);
    });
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
    const half = Math.ceil(size / 2);
    for (let y = 0; y < half; y++) {
        const start = y * size;
        for (let x = 0; x < half; x++) {
            const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
            const value = Math.round(255 * clamp(outer + 0.5 - d, 0, 1));
            alpha[start + x] = alpha[start + size - 1 - x] = value;
        }
        alpha.copyWithin((size - 1 - y) * size, start, start + size);
    }
    cachedMask = {size, outer, alpha};
    return alpha;
}
