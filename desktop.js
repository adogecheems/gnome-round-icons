// SPDX-License-Identifier: GPL-2.0-or-later
// Run outside GNOME Shell so reading desktop files never blocks the compositor.
import {bindtextdomain} from 'gettext';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import {options, samples, themeDiameter} from './options.js';
import {measure} from './outline.js';
import {render} from './render.js';

const domain = 'gnome-round-icons';
const root = Gio.File.new_for_uri(import.meta.url).get_parent();
bindtextdomain(domain, root.get_child('locale').get_path());
const _ = message => GLib.dgettext(domain, message);

const [mode, directory] = ARGV;
if (!['--apply', '--restore', '--preview'].includes(mode))
    throw new Error(_('Usage: gjs -m desktop.js --preview|--apply|--restore [desktop directory]'));
const path = directory ?? GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP);
if (!path)
    throw new Error(_('Specify a desktop directory separate from your home directory.'));
const folder = Gio.File.new_for_path(path);
const directoryId = file => file.query_info('id::file', Gio.FileQueryInfoFlags.NONE, null)
    .get_attribute_string('id::file');
const home = Gio.File.new_for_path(GLib.get_home_dir());
const homeId = directoryId(home);
if (folder.equal(home) || (homeId && directoryId(folder) === homeId))
    throw new Error(_('Specify a desktop directory separate from your home directory.'));
const dest = Gio.File.new_for_path(GLib.build_filenamev([
    GLib.get_user_data_dir(), 'round-icons@gnome.mmoe.work', 'desktop']));
const attr = 'metadata::custom-icon';
let theme, config;
function themedPath(name, size) {
    if (!theme.has_icon(name))
        return null;
    return theme.lookup_icon(name, null, size, 1, Gtk.TextDirection.NONE,
        Gtk.IconLookupFlags.FORCE_REGULAR).get_file()?.get_path();
}
if (mode !== '--restore') {
    Gtk.init();
    theme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default());
    const schemas = root.get_child('schemas');
    const source = Gio.SettingsSchemaSource.new_from_directory(schemas.get_path(),
        Gio.SettingsSchemaSource.get_default(), false);
    const [, data] = root.get_child('metadata.json').load_contents(null);
    const schemaId = JSON.parse(new TextDecoder().decode(data))['settings-schema'];
    config = options(new Gio.Settings({settings_schema: source.lookup(schemaId, false)}));
    if (!config.diameter) {
        const ratios = [];
        for (const name of samples) {
            const file = themedPath(name, 64);
            if (!file)
                continue;
            try {
                ratios.push(measure(GdkPixbuf.Pixbuf.new_from_file_at_scale(file, 64, 64, true)));
            } catch {
                // A missing or unsupported sample should not block conversion.
            }
        }
        config.diameter = themeDiameter(ratios);
    }
}

function convert(file) {
    const rule = config.overrides[file.get_basename()];
    if (rule === 'keep')
        return null;
    const entry = new GLib.KeyFile();
    entry.load_from_file(file.get_path(), GLib.KeyFileFlags.NONE);
    const name = entry.get_string('Desktop Entry', 'Icon');
    const source = GLib.path_is_absolute(name) ? name : themedPath(name, 256);
    if (!source || !GLib.file_test(source, GLib.FileTest.IS_REGULAR))
        throw new Error(_('Cannot read the local icon.'));
    return render(GdkPixbuf.Pixbuf.new_from_file_at_scale(source, 256, 256, true), {
        mode: rule ?? config.mode, size: 256, diameter: config.diameter,
        force: rule === 'fit' || rule === 'crop',
    });
}

function process(info) {
    const name = info.get_name();
    if (!name.endsWith('.desktop') || info.get_file_type() !== Gio.FileType.REGULAR)
        return;
    const file = folder.get_child(name);
    const custom = info.get_attribute_string(attr);
    const current = custom ? Gio.File.new_for_uri(custom) : null;
    if (current && (!current.get_parent()?.equal(dest) ||
        !/^[0-9a-f]{64}\.png$/.test(current.get_basename()))) {
        print(_('Keeping custom icon'), name);
        return;
    }
    const icon = mode === '--restore' ? null : convert(file);
    if (icon) {
        const bytes = icon.get_bytes();
        const hash = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes);
        const target = dest.get_child(hash + '.png');
        // Check the file as well as the metadata before declaring a hit.
        // A truncated PNG must be repaired even if its URI hasn't changed.
        const stat = target.query_exists(null) && target.query_info('standard::size,standard::type',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        const ready = stat && stat.get_file_type() === Gio.FileType.REGULAR &&
            stat.get_size() === bytes.get_size() && bytes.equal(target.load_bytes(null)[0]);
        if (current?.equal(target) && ready) {
            print(_('No change'), name);
            return;
        }
        if (mode === '--preview') {
            print(_('Would convert'), name);
            return;
        }
        if (!ready) {
            GLib.mkdir_with_parents(dest.get_path(), 0o700);
            GLib.file_set_contents(target.get_path(), bytes.get_data());
        }
        file.set_attribute_string(attr, target.get_uri(), Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        print(_('Converted'), name);
    } else if (mode === '--preview') {
        print(custom ? _('Would restore') : _('No change'), name);
    } else if (custom) {
        // GJS cannot unset a file attribute with Gio.FileAttributeType.INVALID.
        Gio.Subprocess.new(['gio', 'set', '-n', '-d', file.get_path(), attr],
            Gio.SubprocessFlags.NONE).wait_check(null);
        print(_('Restored'), name);
    }
}
const files = folder.enumerate_children('standard::name,standard::type,' + attr,
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
let info, failures = 0;
while ((info = files.next_file(null))) {
    try {
        process(info);
    } catch (e) {
        failures++;
        printerr(info.get_name(), e.message);
    }
}
files.close(null);
if (failures)
    throw new Error(_('Some shortcuts could not be processed.'));
