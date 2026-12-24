// SPDX-License-Identifier: GPL-2.0-or-later
// Neutral base for untinted icons and the zero end of the strength slider.
export function backplate(a) {
    const [r, g, b] = a.mean;
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 171;
    return a.mean.map(c => Math.round((light ? 28 : 219) + c * 0.14));
}
