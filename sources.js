// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {io} from './cache.js';

const MAX_INPUT = 1024 * 1024;
// Only transform application artwork. Encoded results written by another
// component are left untouched, including when an icon changes in place.
export function iconKey(icon) {
    if (icon instanceof Gio.FileIcon && !icon.get_file().is_native())
        return null;
    if (icon instanceof Gio.ThemedIcon || icon instanceof Gio.FileIcon) {
        const value = icon.to_string();
        if (value)
            return (icon instanceof Gio.FileIcon ? 'file:' : 'theme:') + value;
    }
    return null;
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
        if (seen.has(path) || cancel.is_cancelled())
            return null;
        seen.add(path);
        if (depth)
            watch.track(path, identity, true);
        const info = await io(file, 'query_info', 'standard::size,standard::type,standard::symlink-target',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, cancel);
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
export async function fileKey(path, cancel, watch = null, identity = null) {
    if (!path || !GLib.path_is_absolute(path) || cancel.is_cancelled())
        return null;
    const file = Gio.File.new_for_path(path);
    const priority = GLib.PRIORITY_DEFAULT;
    let stream;
    try {
        const info = watch && identity ? await artworkInfo(file, cancel, watch, identity)
            : await io(file, 'query_info', 'standard::size,standard::type',
                Gio.FileQueryInfoFlags.NONE, priority, cancel);
        if (!info || cancel.is_cancelled())
            return null;
        const size = info.get_size();
        if (info.get_file_type() !== Gio.FileType.REGULAR || !size || size > MAX_INPUT)
            return null;
        stream = await io(file, 'read', priority, cancel);
        const data = await io(stream, 'read_bytes', size + 1, priority, cancel);
        if (data.get_size() === size && !cancel.is_cancelled())
            return 'art:' + GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, data);
    } catch {
        // Use the pixel-based fallback for unsupported or unreadable files.
    } finally {
        if (stream)
            io(stream, 'close', priority, null).catch(() => {});
    }
    return null;
}

// Reuse decoded originals across different diameters and modes. Never hold actors or GIcons here.
export class SourceCache {
    constructor({limit = 128, byteLimit = 16 * 1024 * 1024} = {}) {
        this._limit = limit;
        this._byteLimit = byteLimit;
        this._images = new Map();
        this._bytes = 0;
    }

    get(key) {
        const image = this._images.get(key);
        if (image) {
            this._images.delete(key);
            this._images.set(key, image);
        }
        return image;
    }

    put(key, image) {
        const bytes = image.get_byte_length();
        if (this._images.has(key))
            this._remove(key);
        if (bytes > this._byteLimit || this._limit <= 0)
            return;
        while (this._images.size >= this._limit || this._bytes + bytes > this._byteLimit)
            this._remove(this._images.keys().next().value);
        this._images.set(key, image);
        this._bytes += bytes;
    }

    _remove(key) {
        this._bytes -= this._images.get(key).get_byte_length();
        this._images.delete(key);
    }

    clear() {
        this._images.clear();
        this._bytes = 0;
    }
}

// Watch shared icon directories, not every application or every repaint.
// Match both sides of an atomic rename and batch the resulting events.
export class ArtworkWatch {
    constructor(changed) {
        this._changed = changed;
        this._directories = new Map();
        this._files = new Map();
        this._byPath = new Map();
        this._dirty = new Set();
        this._timer = 0;
    }

    track(path, identity, alias = false) {
        if (!path || !GLib.path_is_absolute(path) || !identity)
            return;
        const file = Gio.File.new_for_path(path);
        const directory = file.get_parent();
        if (!directory)
            return;
        const root = directory.get_path();
        if (!this._directories.has(root)) {
            if (this._directories.size >= 32)
                return;
            try {
                const monitor = directory.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
                const signal = monitor.connect('changed', (_monitor, first, second) => {
                    this._mark(first);
                    if (second)
                        this._mark(second);
                });
                this._directories.set(root, {monitor, signal});
            } catch {
                // Backends without monitors still receive Shell theme changes.
                return;
            }
        }
        if (!alias) {
            this._forget(identity);
            if (this._files.size >= 512)
                this._forget(this._files.keys().next().value);
            this._files.set(identity, new Set());
        }
        const paths = this._files.get(identity);
        if (!paths)
            return;
        const name = file.get_path();
        paths.add(name);
        if (!this._byPath.has(name))
            this._byPath.set(name, new Set());
        this._byPath.get(name).add(identity);
    }

    _forget(identity) {
        const paths = this._files.get(identity);
        if (!paths)
            return;
        for (const path of paths) {
            const ids = this._byPath.get(path);
            ids.delete(identity);
            if (!ids.size)
                this._byPath.delete(path);
        }
        this._files.delete(identity);
    }

    _mark(file) {
        // Directory monitors also report writes to unrelated artwork.
        const ids = this._byPath.get(file.get_path());
        if (!ids)
            return;
        for (const identity of ids)
            this._dirty.add(identity);
        if (this._dirty.size && !this._timer) {
            this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 90, () => {
                this._timer = 0;
                const dirty = this._dirty;
                this._dirty = new Set();
                this._changed(dirty);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    clear() {
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
        for (const {monitor, signal} of this._directories.values()) {
            monitor.disconnect(signal);
            monitor.cancel();
        }
        this._directories.clear();
        this._files.clear();
        this._byPath.clear();
        this._dirty.clear();
    }
}
