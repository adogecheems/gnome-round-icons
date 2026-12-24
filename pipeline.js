// SPDX-License-Identifier: GPL-2.0-or-later
import {encode, isRound, outline} from './outline.js';

// The two stages exchange unencoded pixels. Capture the foreground mask
// only when the second stage can use it. No stage reads the other's settings.
export function compose(source, options, shape, paint) {
    if (options.mode === 'keep')
        return null;
    const layer = shape?.(source, options, !!paint && !!options.accent);
    const base = layer?.pic ?? source;
    if (paint && (options.accent || options.circleAccent)) {
        // RGB files need an explicit alpha channel for the color pass.
        const rgba = base.get_has_alpha() ? base : base.add_alpha(false, 0, 0, 0);
        const analysis = outline(rgba);
        if (analysis) {
            const accent = !layer && isRound(analysis) ? options.circleAccent : options.accent;
            if (accent) {
                const result = paint(rgba, accent, options.protectFamily, layer?.layers ?? {}, analysis);
                if (result !== rgba)
                    return encode(result);
            }
        }
    }
    return layer ? encode(base) : null;
}
