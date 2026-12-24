// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';

// The standard libadwaita accent palette. GTK and libadwaita cannot be
// imported in the Shell process. Keep the same mapping for the CLI.
const palette = {
    blue: [53, 132, 228], teal: [33, 144, 164], green: [58, 148, 74],
    yellow: [200, 136, 0], orange: [237, 91, 0], red: [230, 45, 66],
    pink: [213, 97, 153], purple: [145, 65, 172], slate: [111, 131, 150],
};

export function systemColors() {
    const schema = Gio.SettingsSchemaSource.get_default()?.lookup('org.gnome.desktop.interface', true);
    return schema?.has_key('accent-color') ? new Gio.Settings({settings_schema: schema}) : null;
}

export function readAccent(system) {
    if (!system)
        return null;
    const rgb = palette[system.get_string('accent-color')];
    if (!Array.isArray(rgb))
        return null;
    const dark = system.settings_schema.has_key('color-scheme') &&
        system.get_string('color-scheme') === 'prefer-dark';
    return {rgb, dark};
}

export const schemaId = 'org.gnome.shell.extensions.round-icons';
export const samples = ['org.gnome.Calculator', 'org.gnome.Settings',
    'org.gnome.clocks', 'org.gnome.Nautilus', 'org.gnome.Calendar',
    'org.gnome.TextEditor', 'org.gnome.SystemMonitor'];

// A zero-strength tint is the same as disabling it. In particular this
// keeps native icons as their original GIcons without re-encoding them.
export function accentAt(accent, percent) {
    return accent && percent > 0 ? {...accent, strength: Math.min(100, percent) / 100} : null;
}

export function options(settings, system = null) {
    const accent = readAccent(system);
    return {
        accent: settings.get_boolean('follow-accent')
            ? accentAt(accent, settings.get_int('background-strength')) : null,
        circleAccent: settings.get_boolean('tint-circles')
            ? accentAt(accent, settings.get_int('circle-strength')) : null,
        mode: settings.get_string('mode'),
        diameter: settings.get_boolean('auto-size') ? 0 : settings.get_int('diameter') / 100,
        overrides: settings.get_value('overrides').deepUnpack(),
    };
}

export function themeDiameter(ratios) {
    const valid = ratios.filter(v => v >= 0.65 && v <= 1).sort((a, b) => a - b);
    return valid.length < 3 ? 0.85 : Math.max(0.74, Math.min(0.98,
        valid[Math.floor(valid.length / 2)]));
}
