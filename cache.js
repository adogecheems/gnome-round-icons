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

// LRU entries carry the size of the payload in bytes. Clearing an index
// on shutdown releases memory, whereas eviction also removes the disk file.
export class ByteCache {
    constructor(limit, byteLimit, onEvict = null) {
        this._items = new Map();
        this._limit = limit;
        this._byteLimit = byteLimit;
        this._onEvict = onEvict;
        this._bytes = 0;
    }

    has(key) {
        return this._items.has(key);
    }

    get(key) {
        const item = this._items.get(key);
        if (item) {
            this._items.delete(key);
            this._items.set(key, item);
        }
        return item;
    }

    set(key, item) {
        this.delete(key);
        if (this._limit < 1 || item.size > this._byteLimit) {
            this._onEvict?.(item);
            return;
        }
        while (this._items.size >= this._limit || this._bytes + item.size > this._byteLimit)
            this.delete(this._items.keys().next().value);
        this._items.set(key, item);
        this._bytes += item.size;
    }

    delete(key) {
        const item = this._items.get(key);
        if (!item)
            return;
        this._items.delete(key);
        this._bytes -= item.size;
        this._onEvict?.(item);
    }

    deleteIf(matches) {
        for (const [key, item] of this._items) {
            if (matches(item))
                this.delete(key);
        }
    }

    clear() {
        this._items.clear();
        this._bytes = 0;
    }
}

// A read-only cache or a missing icon must not prevent rendering.
// Report programming errors rather than silently treating them as misses.
export function ioFailure(error) {
    if (!(error instanceof Gio.IOErrorEnum))
        console.error(error);
}

// One byte beyond the expected length catches files that grew after stat
// without reading arbitrary amounts of data into the Shell process.
export async function readExact(file, size, cancel) {
    const stream = await io(file, 'read', GLib.PRIORITY_DEFAULT, cancel);
    try {
        const bytes = await io(stream, 'read_bytes', size + 1, GLib.PRIORITY_DEFAULT, cancel);
        return bytes.get_size() === size ? bytes : null;
    } finally {
        io(stream, 'close', LOW, null).catch(ioFailure);
    }
}

export class DiskCache {
    constructor(directory, {limit = 512, byteLimit = 24 * 1024 * 1024} = {}) {
        this._dir = directory;
        this._byteLimit = Math.min(MAX_FILE, byteLimit);
        this._entries = new ByteCache(limit, byteLimit, item => this._delete(item.file));
        this._writing = new Set();
        this._deleting = new Map();
        this._cancel = new Gio.Cancellable();
        this.ready = this._open().catch(error => {
            ioFailure(error);
            return false;
        });
    }

    dispose() {
        this._cancel.cancel();
        this._entries.clear();
        this._writing.clear();
        this._deleting.clear();
    }

    async _open() {
        const flags = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS;
        const priority = GLib.PRIORITY_DEFAULT;
        try {
            await io(this._dir, 'make_directory', priority, this._cancel);
        } catch (error) {
            if (!(error instanceof Gio.IOErrorEnum) || error.code !== Gio.IOErrorEnum.EXISTS)
                throw error;
        }
        const info = await io(this._dir, 'query_info', 'standard::type', flags, priority, this._cancel);
        if (info.get_file_type() !== Gio.FileType.DIRECTORY)
            return false;

        const files = await io(this._dir, 'enumerate_children',
            'standard::name,standard::type,standard::size,time::modified', flags, priority, this._cancel);
        const entries = [];
        try {
            while (!this._cancel.is_cancelled()) {
                const batch = await io(files, 'next_files', 64, priority, this._cancel);
                if (!batch.length)
                    break;
                for (const item of batch) {
                    const entry = this._parse(item);
                    if (entry)
                        entries.push(entry);
                }
            }
        } finally {
            await io(files, 'close', priority, null);
        }
        if (this._cancel.is_cancelled())
            return false;
        entries.sort((a, b) => a.time - b.time);
        for (const item of entries)
            this._entries.set(item.key, item);
        return true;
    }

    _parse(item) {
        const name = item.get_name();
        const match = ENTRY.exec(name) ?? ORIGINAL.exec(name);
        if (!match || item.get_file_type() !== Gio.FileType.REGULAR)
            return null;
        const size = item.get_size();
        const file = this._dir.get_child(name);
        if (size > this._byteLimit || (match[2] ? !size : size !== 1)) {
            this._delete(file);
            return null;
        }
        return {key: match[1], hash: match[2], ratio: match[3] === 'ratio', file, size,
            time: item.get_attribute_uint64('time::modified')};
    }

    _delete(file) {
        // A repaired PNG can have the same name as the damaged file.
        // A writer waits for this unlink before replacing the file.
        const name = file.get_basename();
        if (this._deleting.has(name))
            return;
        const removal = io(file, 'delete', LOW, this._cancel)
            .catch(ioFailure)
            .finally(() => this._deleting.delete(name));
        this._deleting.set(name, removal);
    }

    // undefined means a miss. null means the original artwork is intentional.
    async get(key, cancel, sample = false) {
        if (!await this.ready || cancel.is_cancelled())
            return undefined;
        const item = this._entries.get(key);
        if (!item)
            return undefined;
        if (!item.hash)
            return null;
        if (sample !== item.ratio || (sample && item.size > 32)) {
            this._entries.delete(key);
            return undefined;
        }

        const bytes = await readExact(item.file, item.size, cancel).catch(ioFailure);
        // Another request may have evicted or repaired this key during I/O.
        if (cancel.is_cancelled() || this._entries.get(key) !== item)
            return undefined;
        if (bytes && GLib.compute_checksum_for_bytes(SHA256, bytes) === item.hash) {
            if (!sample)
                return Gio.BytesIcon.new(bytes);
            const text = new TextDecoder().decode(bytes.get_data());
            const value = Number(text);
            if (value >= 0 && value <= 2 && String(value) === text)
                return value;
        }
        this._entries.delete(key);
        return undefined;
    }

    async put(key, icon) {
        // Existing entries must not occupy write slots. Startup may add
        // more entries while we wait for the index.
        if (this._entries.has(key) || this._writing.has(key) || this._writing.size >= 8)
            return;
        this._writing.add(key);
        try {
            if (!await this.ready || this._cancel.is_cancelled() || this._entries.has(key))
                return;
            const ratio = typeof icon === 'number';
            const bytes = ratio ? new GLib.Bytes(new TextEncoder().encode(String(icon)))
                : icon ? icon.get_bytes() : new GLib.Bytes(Uint8Array.of(1));
            const size = bytes.get_size();
            if (size > this._byteLimit)
                return;
            const hash = ratio || icon ? GLib.compute_checksum_for_bytes(SHA256, bytes) : null;
            const name = hash ? `${key}-${hash}.${ratio ? 'ratio' : 'png'}` : `${key}.original`;
            const pending = this._deleting.get(name);
            if (pending) {
                await pending;
                if (this._cancel.is_cancelled())
                    return;
            }
            const file = this._dir.get_child(name);
            const flags = Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION;
            await io(file, 'replace_contents_bytes', bytes, null, false, flags, this._cancel);
            if (!this._cancel.is_cancelled())
                this._entries.set(key, {hash, ratio, file, size});
        } catch (error) {
            ioFailure(error);
        } finally {
            this._writing.delete(key);
        }
    }
}
