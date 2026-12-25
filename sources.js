// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {ByteCache, io, ioFailure, readExact} from './cache.js';

const MAX_INPUT = 1024 * 1024;

// Only transform application artwork. Encoded results written by another
// component are left untouched, including when an icon changes in place.
export function isAppIcon(icon) {
    return icon instanceof Gio.ThemedIcon ||
        (icon instanceof Gio.FileIcon && icon.get_file().is_native());
}

export function iconKey(icon) {
    if (!isAppIcon(icon))
        return null;
    const value = icon.to_string();
    if (!value)
        return null;
    return (icon instanceof Gio.FileIcon ? 'file:' : 'theme:') + value;
}

// Some desktop launchers name an installed icon by absolute path.
// Only the system icon trees qualify, never an arbitrary local image.
export function isInstalledIcon(icon) {
    if (!(icon instanceof Gio.FileIcon))
        return false;
    const file = icon.get_file();
    return file.is_native() && GLib.get_system_data_dirs().some(dir =>
        file.has_prefix(Gio.File.new_for_path(GLib.build_filenamev([dir, 'icons']))));
}

// A theme may contain several layers of symbolic aliases. Observe each
// link and its target, including a missing target that may be restored.
async function artworkInfo(file, cancel, watch, identity) {
    const seen = new Set();
    for (let depth = 0; depth <= 8; depth++) {
        const path = file.get_path();
        if (seen.has(path))
            return null;
        seen.add(path);
        watch.track(file, identity, depth > 0);
        const info = await io(file, 'query_info', 'standard::size,standard::type,standard::symlink-target',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, cancel);
        if (cancel.is_cancelled())
            return null;
        if (info.get_file_type() !== Gio.FileType.SYMBOLIC_LINK)
            return info;
        const target = info.get_symlink_target();
        if (!target)
            return null;
        file = GLib.path_is_absolute(target) ? Gio.File.new_for_path(target)
            : file.get_parent().resolve_relative_path(target);
    }
    return null;
}

// Hash the compressed file, before invoking St's SVG or PNG decoder. A
// filename or an mtime alone cannot identify artwork replaced in place.
export async function fileKey(path, cancel, watch, identity) {
    if (!path || !GLib.path_is_absolute(path) || cancel.is_cancelled())
        return null;
    const file = Gio.File.new_for_path(path);
    try {
        const info = await artworkInfo(file, cancel, watch, identity);
        if (!info)
            return null;
        const size = info.get_size();
        if (info.get_file_type() !== Gio.FileType.REGULAR || !size || size > MAX_INPUT)
            return null;
        const data = await readExact(file, size, cancel);
        if (!data || cancel.is_cancelled())
            return null;
        return 'art:' + GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, data);
    } catch (error) {
        ioFailure(error);
        return null;
    }
}

// Reuse decoded originals across different diameters and modes. Never hold actors or GIcons here.
export class SourceCache {
    constructor({limit = 128, byteLimit = 16 * 1024 * 1024} = {}) {
        this._images = new ByteCache(limit, byteLimit);
    }

    get(key) {
        return this._images.get(key)?.image;
    }

    put(key, image) {
        this._images.set(key, {image, size: image.get_byte_length()});
    }

    clear() {
        this._images.clear();
    }
}

// Observe shared icon directories, matching both ends of atomic renames.
export class ArtworkWatch {
    constructor(changed) {
        this._changed = changed;
        this._directories = new Map();
        this._files = new Map();
        this._byPath = new Map();
        this._dirty = new Set();
        this._timer = 0;
    }

    clear() {
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
        for (const directory of this._directories.values())
            this._closeDirectory(directory);
        this._files.clear();
        this._byPath.clear();
        this._dirty.clear();
    }

    track(file, identity, alias = false) {
        const parent = file.get_parent();
        if (!parent)
            return;
        const root = parent.get_path();
        if (alias) {
            if (!this._files.has(identity))
                return;
        } else {
            this._forget(identity, root);
            if (this._files.size >= 512)
                this._forget(this._files.keys().next().value, root);
        }
        const name = file.get_path();
        let entry = this._byPath.get(name);
        if (!entry) {
            const directory = this._directories.get(root) ?? this._openDirectory(parent, root);
            if (!directory)
                return;
            directory.count++;
            entry = {directory, ids: new Set()};
            this._byPath.set(name, entry);
        }
        if (!alias)
            this._files.set(identity, new Set());
        this._files.get(identity).add(name);
        entry.ids.add(identity);
    }

    _openDirectory(parent, root) {
        if (this._directories.size >= 32)
            return null;
        let monitor;
        try {
            monitor = parent.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        } catch (error) {
            // Themes on backends without monitors still get Shell change events.
            ioFailure(error);
            return null;
        }
        const signal = monitor.connect('changed', (_monitor, first, second) => {
            this._mark(first);
            if (second)
                this._mark(second);
        });
        const directory = {root, monitor, signal, count: 0};
        this._directories.set(root, directory);
        return directory;
    }

    _closeDirectory({root, monitor, signal}) {
        monitor.disconnect(signal);
        monitor.cancel();
        this._directories.delete(root);
    }

    _forget(identity, nextRoot) {
        const paths = this._files.get(identity);
        if (!paths)
            return;
        for (const path of paths) {
            const {ids, directory} = this._byPath.get(path);
            ids.delete(identity);
            if (ids.size)
                continue;
            this._byPath.delete(path);
            // Retain the monitor on a same-directory refresh. Release an
            // unused directory so changes of icon paths cannot exhaust the cap.
            if (--directory.count === 0 && directory.root !== nextRoot)
                this._closeDirectory(directory);
        }
        this._files.delete(identity);
    }

    _mark(file) {
        const entry = this._byPath.get(file.get_path());
        if (!entry)
            return;
        for (const identity of entry.ids)
            this._dirty.add(identity);
        if (this._timer)
            return;
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 90, () => {
            this._timer = 0;
            const dirty = this._dirty;
            this._dirty = new Set();
            this._changed(dirty);
            return GLib.SOURCE_REMOVE;
        });
    }
}
