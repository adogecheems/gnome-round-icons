// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {schemaId, systemColors, readAccent} from './options.js';
import {isRound, outline} from './outline.js';
import {compose} from './pipeline.js';
import {tint} from './tint.js';

// Only preview actual theme artwork of the requested shape.
function addPreviews(rows, system) {
    const theme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default());
    const previews = new Map();
    for (const name of ['org.gnome.Settings', 'org.gnome.Calculator', 'org.gnome.clocks',
        'org.gnome.Calendar', 'org.gnome.Nautilus', 'folder', 'utilities-terminal']) {
        if (!theme.has_icon(name))
            continue;
        try {
            const path = theme.lookup_icon(name, null, 80, 1, Gtk.TextDirection.NONE,
                Gtk.IconLookupFlags.FORCE_REGULAR).get_file()?.get_path();
            if (!path)
                continue;
            const source = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 80, 80, true);
            const a = outline(source);
            if (!a)
                continue;
            const row = rows[Number(isRound(a))];
            if (previews.has(row))
                continue;
            const image = new Gtk.Image({pixel_size: 40});
            row.add_prefix(image);
            const update = () => {
                const accent = row.active ? readAccent(system) : null;
                const icon = compose(source, {accent, circleAccent: accent}, null, tint);
                if (icon)
                    image.set_from_gicon(icon);
                else
                    image.set_from_pixbuf(source);
            };
            row.connect('notify::active', update);
            previews.set(row, update);
            if (previews.size === rows.length)
                break;
        } catch (error) {
            console.debug(`Accent Icons preview: ${error.message}`);
        }
    }
    const refresh = () => {
        for (const update of previews.values())
            update();
    };
    let signal;
    rows[0].connect('map', () => {
        signal = system.connect('changed', refresh);
        refresh();
    });
    rows[0].connect('unmap', () => system.disconnect(signal));
}

export default class AccentIconsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const _ = this.gettext.bind(this);
        const settings = this.getSettings(schemaId);
        const system = systemColors();
        const page = new Adw.PreferencesPage({title: _('Appearance'), icon_name: 'preferences-desktop-appearance-symbolic'});
        window.add(page);
        window.set_search_enabled(true);
        const group = new Adw.PreferencesGroup({
            title: _('System accent'),
            description: system
                ? _('Change colors without reshaping icons. With Round Icons, shapes are applied first.')
                : _('This desktop does not provide a system accent color. Icons will stay unchanged.'),
        });
        page.add(group);
        const rows = [];
        for (const [key, title] of [
            ['follow-accent', _('Non-round icons and newly rounded icons')],
            ['tint-circles', _('Existing round icons')],
        ]) {
            const row = new Adw.SwitchRow({title});
            group.add(row);
            rows.push(row);
            if (system)
                settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            else
                row.sensitive = false;
        }
        if (system)
            addPreviews(rows, system);

        const apps = new Adw.PreferencesGroup({
            title: _('Keep original colors'),
            description: _('Switch on to skip coloring for an app. Its shape settings are unaffected.'),
        });
        page.add(apps);
        const excluded = new Set(settings.get_strv('excluded'));
        const list = Gio.AppInfo.get_all().filter(app => app.should_show() && app.get_id());
        list.sort((a, b) => Number(excluded.has(b.get_id())) - Number(excluded.has(a.get_id())) ||
            a.get_display_name().localeCompare(b.get_display_name()));
        for (const app of list) {
            const id = app.get_id();
            const row = new Adw.SwitchRow({
                title: GLib.markup_escape_text(app.get_display_name(), -1),
                subtitle: GLib.markup_escape_text(id, -1),
                active: excluded.has(id),
            });
            if (app.get_icon()) {
                const image = Gtk.Image.new_from_gicon(app.get_icon());
                image.pixel_size = 32;
                row.add_prefix(image);
            }
            row.connect('notify::active', () => {
                const current = new Set(settings.get_strv('excluded'));
                if (row.active)
                    current.add(id);
                else
                    current.delete(id);
                settings.set_strv('excluded', [...current]);
            });
            apps.add(row);
        }
    }
}
