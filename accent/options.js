// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';

// The standard libadwaita accent palette. GTK and libadwaita cannot be
// imported in the Shell process. Use the same mapping for preferences.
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

export const schemaId = 'org.gnome.shell.extensions.accent-icons';

export function options(settings, system) {
    const accent = readAccent(system);
    return {
        accent: settings.get_boolean('follow-accent') ? accent : null,
        circleAccent: settings.get_boolean('tint-circles') ? accent : null,
        excluded: new Set(settings.get_strv('excluded')),
    };
}
