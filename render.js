// SPDX-License-Identifier: GPL-2.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const BILINEAR = GdkPixbuf.InterpType.BILINEAR;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// One bounded analysis pass. Store the silhouette in scan lines so expensive
// radius measurements are proportional to perimeter rather than area.
function outline(source) {
    const ratio = Math.min(1, 80 / Math.max(source.width, source.height));
    const src = ratio === 1 ? source : source.scale_simple(
        Math.max(1, Math.round(source.width * ratio)),
        Math.max(1, Math.round(source.height * ratio)), BILINEAR);
    const {width: w, height: h} = src;
    const data = src.get_pixels(), row = src.get_rowstride(), n = src.get_n_channels();
    const x0 = new Int16Array(h).fill(w), x1 = new Int16Array(h).fill(-1);
    const y0 = new Int16Array(w).fill(h), y1 = new Int16Array(w).fill(-1);
    let peak = 255;
    if (n === 4) {
        peak = 0;
        for (let i = 3; i < data.length && peak < 255; i += 4)
            peak = Math.max(peak, data[i]);
    }
    if (peak < 16)
        return null;
    const threshold = Math.ceil(peak * 0.52);
    let left = w, right = -1, top = h, bottom = -1;
    let count = 0, r = 0, g = 0, b = 0;
    for (let y = 0; y < h; y++) {
        for (let x = 0, i = y * row; x < w; x++, i += n) {
            if (n === 4 && data[i + 3] < threshold)
                continue;
            x0[y] = Math.min(x0[y], x);
            x1[y] = x;
            y0[x] = Math.min(y0[x], y);
            y1[x] = y;
            count++;
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
        }
        if (x1[y] >= 0) {
            left = Math.min(left, x0[y]);
            right = Math.max(right, x1[y]);
            top = Math.min(top, y);
            bottom = y;
        }
    }
    if (!count)
        return null;
    const width = right - left + 1, height = bottom - top + 1;
    const cx = left + width / 2, cy = top + height / 2;
    const half = Math.min(width, height) / 2, radius = Math.max(width, height) / 2;
    const points = [];
    let far2 = 0;
    function edge(x, y) {
        points.push(x + 0.5, y + 0.5);
        far2 = Math.max(far2, (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2);
    }
    for (let y = top; y <= bottom; y++) {
        if (x1[y] < 0)
            continue;
        edge(x0[y], y);
        edge(x1[y], y);
    }
    for (let x = left; x <= right; x++) {
        if (y1[x] < 0)
            continue;
        edge(x, y0[x]);
        edge(x, y1[x]);
    }
    return {w, h, data, row, n, left, top, right, bottom, cx, cy, half, radius,
        points, far: Math.sqrt(far2), threshold, peak, count, fill: count / (width * height),
        mean: [r / count, g / count, b / count]};
}

export function measure(src) {
    const a = outline(src);
    return a ? 2 * a.radius / Math.max(a.w, a.h) : 0;
}

// Look for a continuous circular rim. Permit one local interruption for
// a badge, but reject repeated lobes, gears, rounded squares and ellipses.
function circular(a, cx, cy) {
    const {points, radius} = a;
    const bins = radius < 10 ? 16 : 48;
    const radii = new Float32Array(bins);
    for (let i = 0; i < points.length; i += 2) {
        const x = points[i] - cx, y = points[i + 1] - cy;
        const k = Math.floor((Math.atan2(y, x) / (2 * Math.PI) + 0.5) * bins) % bins;
        radii[k] = Math.max(radii[k], Math.sqrt(x * x + y * y));
    }
    const median = radii.slice().sort()[bins / 2];
    if (median < 2 || median < 0.75 * radius)
        return false;
    const tolerance = Math.max(0.86, median * 0.044);
    let outliers = 0, gaps = 0, inward = 0;
    let failed = Math.abs(radii[bins - 1] - median) > tolerance;
    for (const r of radii) {
        const bad = Math.abs(r - median) > tolerance;
        if (bad && !failed)
            gaps++;
        if (bad)
            outliers++;
        if (r < median - tolerance)
            inward++;
        failed = bad;
    }
    if (outliers <= 1 && a.far <= radius + tolerance)
        return true;
    return gaps <= 2 && inward <= 1 && outliers <= bins / 4;
}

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

function tilePlan(a) {
    const {cx, cy, half, data, row, n, left, top, right, bottom} = a;
    if (half < 4 || half / a.radius < 0.86 || a.fill < 0.87 || a.peak < 235)
        return null;
    const bg = background(a);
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
    if (holes > a.count * 0.009 || (!bg && variation < a.count * 0.55 && corners > a.count * 0.001))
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

// Only tint new backplates. Prefer the system brightness unless it would
// put a dark mark on a dark plate or a light mark on a light plate.
function backplate(mean, accent) {
    const luma = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
    if (!accent)
        return mean.map(c => Math.round((luma > 171 ? 28 : 219) + c * 0.14));
    const dark = luma > (accent.dark ? 112 : 153);
    const tint = accent.dark ? 0.46 : 0.34;
    return accent.rgb.map(c => Math.round(c * tint + (dark ? 14 : 255) * (1 - tint)));
}

export function analyze(source, {mode = 'auto', force = false, accent = null} = {}) {
    if (mode === 'keep')
        return null;
    const a = outline(source);
    if (!a)
        return null;
    if (!force && a.n === 4 && a.half >= a.radius * 0.81 &&
        (circular(a, a.cx, a.cy) ||
         ((a.cx !== a.w / 2 || a.cy !== a.h / 2) && circular(a, a.w / 2, a.h / 2))))
        return null;
    const tile = mode === 'auto' ? tilePlan(a) : null;
    const fit = mode === 'crop' ? a.half * 0.98 : tile?.fit ?? (a.far + 0.71) / 0.91;
    const color = backplate(a.mean, accent);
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

export function render(source, options = {}) {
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
    source.composite(dst, x0, y0, Math.min(size, ox + Math.round(w * scale)) - x0,
        Math.min(size, oy + Math.round(h * scale)) - y0, ox, oy,
        scale * w / source.width, scale * h / source.height, BILINEAR, 255);
    const result = dst.get_pixels();
    const mask = circleMask(size, outer);
    for (let i = 0; i < mask.length; i++)
        result[4 * i + 3] = mask[i];
    const [, png] = rgba(result, size).save_to_bufferv('png', ['compression'], ['1']);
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
