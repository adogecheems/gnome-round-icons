// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {modes, options, samples, themeDiameter} from './options.js';
import {measure} from './outline.js';
import {clearMask, render} from './render.js';

function loadIcon(theme, name, size) {
    if (!theme.has_icon(name))
        return null;
    const icon = theme.lookup_icon(name, null, size, 1, Gtk.TextDirection.NONE,
        Gtk.IconLookupFlags.FORCE_REGULAR);
    const path = icon.get_file()?.get_path();
    if (!path || icon.get_icon_name()?.endsWith('-symbolic'))
        return null;
    try {
        return GdkPixbuf.Pixbuf.new_from_file_at_scale(path, size, size, true);
    } catch (error) {
        console.debug(`Round Icons preview (${name}): ${error.message}`);
        return null;
    }
}

function addPreview(group, settings) {
    const theme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default());
    const box = new Gtk.Box({
        spacing: 18,
        halign: Gtk.Align.CENTER,
        margin_top: 12,
        margin_bottom: 12,
    });
    const previews = [];
    let systemDiameter, changed, themeChanged;
    let timer = 0;

    function update() {
        const config = options(settings);
        const diameter = config.diameter || systemDiameter;
        for (const item of previews) {
            const rule = config.overrides[item.name + '.desktop'];
            const force = rule === 'fit' || rule === 'crop';
            const mode = rule ?? config.mode;
            const key = [mode, force, diameter].join(':');
            if (key === item.key)
                continue;
            const result = render(item.source, {size: item.size, mode, force, diameter});
            item.image.set_from_gicon(result ?? Gio.ThemedIcon.new(item.name));
            item.key = key;
        }
    }

    function cancelUpdate() {
        if (timer)
            GLib.Source.remove(timer);
        timer = 0;
    }

    function queueUpdate() {
        cancelUpdate();
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
            timer = 0;
            update();
            return GLib.SOURCE_REMOVE;
        });
    }

    function reload() {
        cancelUpdate();
        for (const {image} of previews)
            box.remove(image);
        previews.length = 0;
        const ratios = [];
        const size = Math.min(384, Math.max(160, 128 * box.get_scale_factor()));
        // Match the Shell's full diameter sample, but only render four previews.
        for (const name of samples) {
            const sample = loadIcon(theme, name, 64);
            if (!sample)
                continue;
            ratios.push(measure(sample));
            if (previews.length === 4)
                continue;
            const source = loadIcon(theme, name, size);
            if (!source)
                continue;
            const image = new Gtk.Image({pixel_size: 44, tooltip_text: name});
            box.append(image);
            previews.push({image, name, size, source});
        }
        systemDiameter = themeDiameter(ratios);
        update();
    }

    box.connect('map', () => {
        themeChanged = theme.connect('changed', reload);
        changed = settings.connect('changed', queueUpdate);
        reload();
    });
    box.connect('unmap', () => {
        cancelUpdate();
        theme.disconnect(themeChanged);
        settings.disconnect(changed);
        clearMask();
    });
    box.connect('notify::scale-factor', () => {
        if (box.get_mapped())
            reload();
    });
    group.add(box);
}

function addDefaults(page, settings, labels, _) {
    const group = new Adw.PreferencesGroup({
        title: _('Default behavior'),
        description: _('Automatic mode uses the outline and edge colors to choose between cropping and adding a background.'),
    });
    page.add(group);
    addPreview(group, settings);

    const mode = new Adw.ComboRow({
        title: _('Non-round icons'),
        model: Gtk.StringList.new(labels),
        selected: modes.indexOf(settings.get_string('mode')),
    });
    mode.connect('notify::selected', row => settings.set_string('mode', modes[row.selected]));
    group.add(mode);

    const auto = new Adw.SwitchRow({
        title: _('Match icon theme'),
        subtitle: _('Estimate the diameter from common app icons in the current theme'),
    });
    settings.bind('auto-size', auto, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(auto);

    const size = Adw.SpinRow.new_with_range(70, 100, 1);
    size.title = _('Diameter (% of canvas)');
    settings.bind('diameter', size, 'value', Gio.SettingsBindFlags.DEFAULT);
    settings.bind('auto-size', size, 'sensitive',
        Gio.SettingsBindFlags.GET | Gio.SettingsBindFlags.INVERT_BOOLEAN);
    group.add(size);
}

function addAppRules(page, settings, labels, _) {
    const group = new Adw.PreferencesGroup({
        title: _('Per-app settings'),
        description: _('Search by app name. App settings override the default. Center cropping can cut off details near the edges.'),
    });
    page.add(group);
    const choices = ['default', ...modes, 'keep'];
    const model = Gtk.StringList.new([_('Use default'), ...labels, _('Keep original')]);
    const rules = settings.get_value('overrides').deepUnpack();
    const apps = [];
    for (const app of Gio.AppInfo.get_all()) {
        const id = app.get_id();
        if (id && app.should_show())
            apps.push({id, title: app.get_display_name(), icon: app.get_icon(), custom: Object.hasOwn(rules, id)});
    }
    apps.sort((a, b) => b.custom - a.custom || a.title.localeCompare(b.title));

    for (const {id, title, icon} of apps) {
        const row = new Adw.ComboRow({
            title,
            use_markup: false,
            subtitle: id,
            model,
            selected: Math.max(0, choices.indexOf(rules[id])),
        });
        if (icon)
            row.add_prefix(new Gtk.Image({gicon: icon, pixel_size: 32}));
        row.connect('notify::selected', item => {
            const current = settings.get_value('overrides').deepUnpack();
            if (item.selected === 0)
                delete current[id];
            else
                current[id] = choices[item.selected];
            settings.set_value('overrides', new GLib.Variant('a{ss}', current));
        });
        group.add(row);
    }
}

export default class RoundIconsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const _ = this.gettext.bind(this);
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({
            title: _('Appearance'),
            icon_name: 'preferences-desktop-appearance-symbolic',
        });
        window.add(page);
        window.set_search_enabled(true);

        const labels = [_('Automatic'), _('Fit entire icon'), _('Center crop')];
        addDefaults(page, settings, labels, _);
        addAppRules(page, settings, labels, _);
    }
}
