// SPDX-License-Identifier: GPL-2.0-or-later
export const modes = ['auto', 'fit', 'crop'];
export const samples = ['org.gnome.Calculator', 'org.gnome.Settings',
    'org.gnome.clocks', 'org.gnome.Nautilus', 'org.gnome.Calendar',
    'org.gnome.TextEditor', 'org.gnome.SystemMonitor'];

export function options(settings) {
    const overrides = settings.get_value('overrides').deepUnpack();
    for (const [id, rule] of Object.entries(overrides)) {
        if (rule !== 'keep' && !modes.includes(rule))
            delete overrides[id];
    }
    return {
        mode: settings.get_string('mode'),
        diameter: settings.get_boolean('auto-size') ? 0 : settings.get_int('diameter') / 100,
        overrides,
    };
}

export function themeDiameter(ratios) {
    const valid = ratios.filter(v => v >= 0.65 && v <= 1).sort((a, b) => a - b);
    if (valid.length < 3)
        return 0.85;
    const median = valid[Math.floor(valid.length / 2)];
    return Math.max(0.74, Math.min(0.98, median));
}
