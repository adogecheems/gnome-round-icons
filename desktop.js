// Run outside GNOME Shell so reading desktop files never blocks the compositor.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import {schemaId, options, samples, themeDiameter} from './options.js';
import {render, measure} from './render.js';

const [mode, directory] = ARGV;
if (!['--apply', '--restore', '--preview'].includes(mode))
    throw new Error('用法：gjs -m desktop.js --preview|--apply|--restore [桌面目录]');
const path = directory ?? GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP);
if (!path || path === GLib.get_home_dir())
    throw new Error('请指定单独的桌面目录');
const folder = Gio.File.new_for_path(path);
const dest = Gio.File.new_for_path(GLib.build_filenamev([
    GLib.get_user_data_dir(), 'round-icons@local', 'desktop']));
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
    const schemas = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('schemas');
    const source = Gio.SettingsSchemaSource.new_from_directory(schemas.get_path(),
        Gio.SettingsSchemaSource.get_default(), false);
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
        throw new Error('无法读取本地图标');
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
    if (custom && !Gio.File.new_for_uri(custom).get_parent()?.equal(dest)) {
        print('保留自定义图标', name);
        return;
    }
    const icon = mode === '--restore' ? null : convert(file);
    if (mode === '--preview') {
        print(icon ? '可转换' : '保持原样', name);
    } else if (icon) {
        const data = icon.get_bytes().get_data();
        const hash = GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, data);
        const target = dest.get_child(hash + '.png');
        GLib.mkdir_with_parents(dest.get_path(), 0o700);
        GLib.file_set_contents(target.get_path(), data);
        file.set_attribute_string(attr, target.get_uri(), Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        print('已转换', name);
    } else if (custom) {
        Gio.Subprocess.new(["gio", "set", "-d", file.get_path(), attr],
            Gio.SubprocessFlags.NONE).wait_check(null);
        print('已还原', name);
    }
}
const files = folder.enumerate_children('standard::name,standard::type,' + attr,
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
let info;
while ((info = files.next_file(null))) {
    try {
        process(info);
    } catch (e) {
        printerr(info.get_name(), e.message);
    }
}
files.close(null);
