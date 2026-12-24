// SPDX-License-Identifier: GPL-2.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const BILINEAR = GdkPixbuf.InterpType.BILINEAR;

// One bounded analysis pass. Store the silhouette in scan lines so expensive
// radius measurements are proportional to perimeter rather than area.
export function outline(source) {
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
        // Rows may contain padding or pixels outside a sub-pixbuf.
        // Only the selected image can define its opacity threshold.
        for (let y = 0; y < h && peak < 255; y++) {
            for (let i = y * row + 3, end = y * row + w * n; i < end; i += n)
                peak = Math.max(peak, data[i]);
        }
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

// Small circles may not touch every angular bin. Test whether one radius
// separates every scanline endpoint from the next pixel outside its rim.
function pixelCircle({radius, half, far, cx, cy, points}) {
    if (radius !== half || radius < 2 || points.length !== 16 * radius)
        return false;
    for (let i = 0; i < points.length; i += 2) {
        const x = points[i] - cx, y = points[i + 1] - cy;
        const direction = i % 4 === 0 ? -1 : 1;
        const next = i < points.length / 2 ? x : y;
        if (x * x + y * y + 2 * next * direction + 1 <= far * far + 1e-8)
            return false;
    }
    return true;
}

export function isRound(a) {
    return a.n === 4 && a.fill < 1 && a.half >= a.radius * 0.81 &&
        ((a.radius < 14 && pixelCircle(a)) || circular(a, a.cx, a.cy) ||
         ((a.cx !== a.w / 2 || a.cy !== a.h / 2) && circular(a, a.w / 2, a.h / 2)));
}

export function encode(image) {
    const [, png] = image.save_to_bufferv('png', ['compression'], ['1']);
    return Gio.BytesIcon.new(new GLib.Bytes(png));
}
