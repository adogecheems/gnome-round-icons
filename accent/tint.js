// SPDX-License-Identifier: GPL-2.0-or-later
import {recolor} from './background.js';

// Preserve the color codes of office suites with repeated silhouettes.
export function protectFamily(id) {
    return /^(wps-office-|libreoffice-|org\.libreoffice\.)/i.test(id ?? '');
}

export function tint(base, accent, family, layers, analysis) {
    return recolor(base, accent, family, layers, analysis).pic;
}
