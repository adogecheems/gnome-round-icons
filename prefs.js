// SPDX-License-Identifier: GPL-2.0-or-later
import GObject from 'gi://GObject';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import {schemaId, samples, themeDiameter, options} from './options.js';
import {render} from './render.js';
import {measure} from './outline.js';

// Render only a handful of examples, even on desktops with hundreds of
// launchers. Reuse the originals while the user adjusts the diameter.
function addPreview(group, settings) {
    const theme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default());
    const box = new Gtk.Box({spacing: 18, halign: Gtk.Align.CENTER,
        margin_top: 12, margin_bottom: 12});
    const previews = [];
    let systemDiameter, changed, themeChanged, timer = 0;
    const load = (name, size) => {
        if (!theme.has_icon(name))
            return null;
        const icon = theme.lookup_icon(name, null, size, 1, Gtk.TextDirection.NONE,
            Gtk.IconLookupFlags.FORCE_REGULAR);
        const path = icon.get_icon_name()?.endsWith('-symbolic') ? null : icon.get_file()?.get_path();
        return path ? GdkPixbuf.Pixbuf.new_from_file_at_scale(path, size, size, true) : null;
    };
    const update = () => {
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
    };
    const reload = () => {
        for (const {image} of previews)
            box.remove(image);
        previews.length = 0;
        const ratios = [];
        const size = Math.min(384, Math.max(160, 128 * box.get_scale_factor()));
        for (const name of samples) {
            try {
                const sample = load(name, 64);
                if (!sample)
                    continue;
                ratios.push(measure(sample));
                if (previews.length >= 4)
                    continue;
                const source = load(name, size);
                if (!source)
                    continue;
                const image = new Gtk.Image({pixel_size: 44, tooltip_text: name});
                box.append(image);
                previews.push({image, name, size, source});
            } catch (error) {
                console.debug(`Round Icons preview: ${error.message}`);
            }
        }
        systemDiameter = themeDiameter(ratios);
        update();
    };
    box.connect('map', () => {
        themeChanged = theme.connect('changed', reload);
        changed = settings.connect('changed', () => {
            if (timer)
                GLib.Source.remove(timer);
            timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
                timer = 0;
                update();
                return GLib.SOURCE_REMOVE;
            });
        });
        reload();
    });
    box.connect('notify::scale-factor', () => {
        if (box.get_mapped())
            reload();
    });
    box.connect('unmap', () => {
        theme.disconnect(themeChanged);
        settings.disconnect(changed);
        if (timer)
            GLib.Source.remove(timer);
        timer = 0;
    });
    group.add(box);
}

export default class RoundIconsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const _ = this.gettext.bind(this);
        const settings = this.getSettings(schemaId);
        const page = new Adw.PreferencesPage({title: _('Appearance'), icon_name: 'preferences-desktop-appearance-symbolic'});
        window.add(page);
        window.set_search_enabled(true);
        const group = new Adw.PreferencesGroup({title: _('Default behavior'),
            description: _('Automatic mode uses the outline and edge colors to choose between cropping and adding a background.')});
        page.add(group);
        addPreview(group, settings);
        const keys = ['auto', 'fit', 'crop'];
        const labels = [_('Automatic'), _('Fit entire icon'), _('Center crop')];
        const mode = new Adw.ComboRow({title: _('Non-round icons'), model: Gtk.StringList.new(labels),
            selected: keys.indexOf(settings.get_string('mode'))});
        mode.connect('notify::selected', () => settings.set_string('mode', keys[mode.selected]));
        group.add(mode);
        const auto = new Adw.SwitchRow({title: _('Match icon theme'), subtitle: _('Estimate the diameter from common app icons in the current theme')});
        group.add(auto);
        settings.bind('auto-size', auto, 'active', Gio.SettingsBindFlags.DEFAULT);
        const size = Adw.SpinRow.new_with_range(70, 100, 1);
        size.title = _('Diameter (% of canvas)');
        group.add(size);
        settings.bind('diameter', size, 'value', Gio.SettingsBindFlags.DEFAULT);
        auto.bind_property('active', size, 'sensitive', GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.INVERT_BOOLEAN);

        const apps = new Adw.PreferencesGroup({title: _('Per-app settings'),
            description: _('Search by app name. App settings override the default. Center cropping can cut off details near the edges.')});
        page.add(apps);
        const choices = ['default', ...keys, 'keep'];
        const model = Gtk.StringList.new([_('Use default'), ...labels, _('Keep original')]);
        const rules = settings.get_value('overrides').deepUnpack();
        const list = Gio.AppInfo.get_all().filter(a => a.should_show() && a.get_id());
        list.sort((a, b) => Number(!!rules[b.get_id()]) - Number(!!rules[a.get_id()]) ||
            a.get_display_name().localeCompare(b.get_display_name()));
        for (const app of list) {
            const id = app.get_id();
            const row = new Adw.ComboRow({title: app.get_display_name(), use_markup: false,
                subtitle: id, model, selected: Math.max(0, choices.indexOf(rules[id]))});
            const icon = app.get_icon();
            if (icon) {
                const image = Gtk.Image.new_from_gicon(icon);
                image.pixel_size = 32;
                row.add_prefix(image);
            }
            row.connect('notify::selected', () => {
                const current = settings.get_value('overrides').deepUnpack();
                if (row.selected === 0)
                    delete current[id];
                else
                    current[id] = choices[row.selected];
                settings.set_value('overrides', new GLib.Variant('a{ss}', current));
            });
            apps.add(row);
        }
    }
}
