// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Bump whenever an identical pixel input could produce a different result.
const RENDER_VERSION = 1;
const SHA256 = GLib.ChecksumType.SHA256;
const LOW = GLib.PRIORITY_LOW;
const MAX_FILE = 768 * 1024;
const ENTRY = /^([a-f0-9]{64})-([a-f0-9]{64})\.(png|ratio)$/;
const ORIGINAL = /^([a-f0-9]{64})\.original$/;

// Auto mode, explicit overrides and calibration must never share a key.
export function shapeKey({size, diameter, mode, force, sample}) {
    return sample ? 'measure:' + size : [size, diameter, mode, !!force].join(':');
}

export function artworkKey(art, config) {
    const fields = [RENDER_VERSION, 'encoded', shapeKey(config), art];
    return GLib.compute_checksum_for_string(SHA256, fields.join(':'), -1);
}

export function cacheKey(image, config) {
    const pixels = GLib.compute_checksum_for_bytes(SHA256, image.read_pixel_bytes());
    const fields = [RENDER_VERSION, 'pixels', shapeKey(config), image.width, image.height,
        image.rowstride, image.has_alpha, pixels];
    return GLib.compute_checksum_for_string(SHA256, fields.join(':'), -1);
}

// Avoid changing Gio prototypes shared by other Shell extensions.
export function io(object, operation, ...args) {
    const finish = operation === 'replace_contents_bytes' ? 'replace_contents_finish' : operation + '_finish';
    return new Promise((resolve, reject) => {
        object[operation + '_async'](...args, (source, task) => {
            try {
                resolve(source[finish](task));
            } catch (error) {
                reject(error);
            }
        });
    });
}

export class DiskCache {
    constructor(directory, {limit = 512, byteLimit = 24 * 1024 * 1024} = {}) {
        this._dir = directory;
        this._limit = limit;
        this._byteLimit = byteLimit;
        this._bytes = 0;
        this._entries = new Map();
        this._writing = new Set();
        this._deleting = new Map();
        this._cancel = new Gio.Cancellable();
        this.ready = this._open().catch(() => false);
    }

    async _open() {
        try {
            await io(this._dir, 'make_directory', GLib.PRIORITY_DEFAULT, this._cancel);
        } catch (error) {
            if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw error;
        }
        const flags = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS;
        const info = await io(this._dir, 'query_info', 'standard::type', flags, GLib.PRIORITY_DEFAULT, this._cancel);
        if (info.get_file_type() !== Gio.FileType.DIRECTORY)
            return false;
        const files = await io(this._dir, 'enumerate_children',
            'standard::name,standard::type,standard::size,time::modified', flags, GLib.PRIORITY_DEFAULT, this._cancel);
        const entries = [];
        try {
            while (!this._cancel.is_cancelled()) {
                const batch = await io(files, 'next_files', 64, GLib.PRIORITY_DEFAULT, this._cancel);
                if (!batch.length)
                    break;
                for (const item of batch) {
                    const name = item.get_name();
                    const match = ENTRY.exec(name) ?? ORIGINAL.exec(name);
                    if (!match || item.get_file_type() !== Gio.FileType.REGULAR)
                        continue;
                    const size = item.get_size(), file = this._dir.get_child(name);
                    if (size > MAX_FILE || (match[2] ? !size : size !== 1)) {
                        this._delete(file);
                        continue;
                    }
                    entries.push({key: match[1], hash: match[2], ratio: match[3] === 'ratio', file, size,
                        time: item.get_attribute_uint64('time::modified')});
                }
            }
        } finally {
            await io(files, 'close', GLib.PRIORITY_DEFAULT, null);
        }
        if (this._cancel.is_cancelled())
            return false;
        entries.sort((a, b) => a.time - b.time);
        for (const item of entries)
            this._insert(item);
        return true;
    }

    _delete(file) {
        // A repaired PNG may have the same name as the damaged file.
        // Never let a pending unlink race its replacement.
        const name = file.get_basename();
        if (!this._deleting.has(name)) {
            const removed = io(file, 'delete', LOW, this._cancel)
                .catch(() => {}).finally(() => this._deleting.delete(name));
            this._deleting.set(name, removed);
        }
    }

    _drop(item) {
        this._entries.delete(item.key);
        this._bytes -= item.size;
        this._delete(item.file);
    }

    _insert(item) {
        const previous = this._entries.get(item.key);
        if (previous)
            this._drop(previous);
        this._entries.set(item.key, item);
        this._bytes += item.size;
        while (this._entries.size > this._limit || this._bytes > this._byteLimit)
            this._drop(this._entries.values().next().value);
    }

    async get(key, cancel, sample = false) {
        // A partially scanned directory can turn every early lookup into a miss.
        if (!await this.ready || cancel.is_cancelled() || this._cancel.is_cancelled())
            return undefined;
        const item = this._entries.get(key);
        if (!item)
            return undefined;
        this._entries.delete(key);
        this._entries.set(key, item);
        if (!item.hash)
            return null;
        if (sample !== item.ratio || (sample && item.size > 32)) {
            this._drop(item);
            return undefined;
        }
        let stream;
        try {
            stream = await io(item.file, 'read', GLib.PRIORITY_DEFAULT, cancel);
            // Limit reads even if the file grew after enumeration.
            const bytes = await io(stream, 'read_bytes', item.size + 1, GLib.PRIORITY_DEFAULT, cancel);
            if (!cancel.is_cancelled() && !this._cancel.is_cancelled() && bytes.get_size() === item.size &&
                GLib.compute_checksum_for_bytes(SHA256, bytes) === item.hash) {
                if (!sample)
                    return Gio.BytesIcon.new(bytes);
                const value = Number(new TextDecoder().decode(bytes.get_data()));
                if (value >= 0 && value <= 2)
                    return value;
            }
        } catch {
            // A miss or unreadable file always falls back to rendering.
        } finally {
            if (stream)
                io(stream, 'close', LOW, null).catch(() => {});
        }
        if (!cancel.is_cancelled() && !this._cancel.is_cancelled() && this._entries.get(key) === item)
            this._drop(item);
        return undefined;
    }

    async put(key, icon) {
        if (this._cancel.is_cancelled() || this._entries.has(key) ||
            this._writing.has(key) || this._writing.size >= 8)
            return;
        this._writing.add(key);
        try {
            if (!await this.ready || this._cancel.is_cancelled() || this._entries.has(key))
                return;
            const ratio = typeof icon === 'number';
            const bytes = ratio ? new GLib.Bytes(new TextEncoder().encode(String(icon)))
                : icon ? icon.get_bytes() : new GLib.Bytes(Uint8Array.of(1));
            const size = bytes.get_size();
            if (size > Math.min(MAX_FILE, this._byteLimit))
                return;
            const hash = ratio || icon ? GLib.compute_checksum_for_bytes(SHA256, bytes) : null;
            const name = hash ? `${key}-${hash}.${ratio ? 'ratio' : 'png'}` : `${key}.original`;
            const pending = this._deleting.get(name);
            if (pending)
                await pending;
            const file = this._dir.get_child(name);
            const flags = Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION;
            await io(file, 'replace_contents_bytes', bytes, null, false, flags, this._cancel);
            if (!this._cancel.is_cancelled())
                this._insert({key, hash, ratio, file, size});
        } catch {
            // Rendering also works on a full or read-only filesystem.
        } finally {
            this._writing.delete(key);
        }
    }

    dispose() {
        this._cancel.cancel();
        this._entries.clear();
        this._bytes = 0;
    }
}
