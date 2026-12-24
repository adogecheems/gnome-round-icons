// SPDX-License-Identifier: GPL-2.0-or-later
import GObject from 'gi://GObject';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import {render} from './render.js';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {schemaId, systemColors, readAccent, accentAt} from './options.js';

// Use a small themed example so the user can see the result without
// leaving preferences. Missing theme artwork must not disable the slider.
function previewSource(circle) {
    const theme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default());
    const name = circle ? 'org.gnome.Settings' : 'org.gnome.Calculator';
    if (!theme.has_icon(name))
        return null;
    const path = theme.lookup_icon(name, null, 80, 1, Gtk.TextDirection.NONE,
        Gtk.IconLookupFlags.FORCE_REGULAR).get_file()?.get_path();
    if (!path)
        return null;
    const src = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 80, 80, true);
    if (!circle)
        return src;
    const rounded = render(src, {size: 80});
    return rounded ? GdkPixbuf.Pixbuf.new_from_stream(
        Gio.MemoryInputStream.new_from_bytes(rounded.get_bytes()), null) : src;
}

function addStrength(group, settings, system, toggle, key, title, hint) {
    const circle = key === 'circle-strength';
    const row = new Adw.ActionRow({title, tooltip_text: hint});
    const scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 100, 1);
    scale.set_round_digits(0);
    scale.set_size_request(150, -1);
    scale.set_valign(Gtk.Align.CENTER);
    scale.update_property([Gtk.AccessibleProperty.LABEL], [title]);
    row.add_suffix(scale);
    group.add(row);
    toggle.bind_property('active', row, 'sensitive', GObject.BindingFlags.SYNC_CREATE);
    settings.bind(key, scale.get_adjustment(), 'value', Gio.SettingsBindFlags.DEFAULT);
    let example;
    try {
        example = previewSource(circle);
    } catch (error) {
        console.debug(`Round Icons preview: ${error.message}`);
    }
    const image = new Gtk.Image({pixel_size: 40});
    if (example)
        row.add_prefix(image);

    function update() {
        const value = Math.round(scale.get_value());
        row.subtitle = `${value}%`;
        if (!example)
            return;
        const tint = accentAt(readAccent(system), toggle.active ? value : 0);
        const params = circle ? {circleAccent: tint} : {force: true, mode: 'fit', accent: tint};
        image.set_from_gicon(render(example, {size: 80, ...params}) ?? example);
    }
    scale.connect('value-changed', update);
    toggle.connect('notify::active', update);
    let signal;
    row.connect('map', () => {
        signal = system.connect('changed', (_system, name) => {
            if (name === 'accent-color' || name === 'color-scheme')
                update();
        });
        update();
    });
    row.connect('unmap', () => system.disconnect(signal));
    update();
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

        const system = systemColors();
        const available = system !== null;
        const hint = _('0% uses the original colors. 100% applies the full adaptive tint.');
        const accent = new Adw.SwitchRow({
            title: _('Use the system accent for new backgrounds'),
            subtitle: available
                ? _('Choose a tint that contrasts with the edges of the artwork.')
                : _('System accent colors are unavailable. Backgrounds use colors from each icon.'),
        });
        group.add(accent);
        if (available) {
            settings.bind('follow-accent', accent, 'active', Gio.SettingsBindFlags.DEFAULT);
            addStrength(group, settings, system, accent, 'background-strength', _('Background tint strength'), hint);
        } else {
            accent.sensitive = false;
        }

        const circles = new Adw.SwitchRow({
            title: _('Tint existing round icons'),
            subtitle: available
                ? _('Use the system accent independently of new backgrounds. Keep original overrides both switches.')
                : _('System accent colors are unavailable.'),
        });
        group.add(circles);
        if (available) {
            settings.bind('tint-circles', circles, 'active', Gio.SettingsBindFlags.DEFAULT);
            addStrength(group, settings, system, circles, 'circle-strength', _('Round icon tint strength'), hint);
        } else {
            circles.sensitive = false;
        }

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
            if (app.get_icon()) {
                const image = Gtk.Image.new_from_gicon(app.get_icon());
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
