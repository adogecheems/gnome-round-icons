// SPDX-License-Identifier: GPL-2.0-or-later
import GObject from 'gi://GObject';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {schemaId, systemColors} from './options.js';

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

        const available = systemColors() !== null;
        const accent = new Adw.SwitchRow({
            title: _('Use the system accent for new backgrounds'),
            subtitle: available
                ? _('Choose a tint that contrasts with the edges of the artwork.')
                : _('System accent colors are unavailable. Backgrounds use colors from each icon.'),
        });
        group.add(accent);
        if (available)
            settings.bind('follow-accent', accent, 'active', Gio.SettingsBindFlags.DEFAULT);
        else
            accent.sensitive = false;

        const circles = new Adw.SwitchRow({
            title: _('Tint existing round icons'),
            subtitle: available
                ? _('Use the system accent independently of new backgrounds. Keep original overrides both switches.')
                : _('System accent colors are unavailable.'),
        });
        group.add(circles);
        if (available)
            settings.bind('tint-circles', circles, 'active', Gio.SettingsBindFlags.DEFAULT);
        else
            circles.sensitive = false;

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
