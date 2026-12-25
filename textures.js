// SPDX-License-Identifier: GPL-2.0-or-later
import St from 'gi://St';

const maxTextures = 256;
const maxBytes = 16 * 1024 * 1024;

// Never reuse a texture for different artwork, even for the same app.
export class Textures {
    constructor() {
        // Capturing is optional on older Shell versions without child
        // notifications or access to the underlying Clutter texture.
        this.supported = !!(St.Icon.find_property('first-child') &&
            St.ImageContent?.prototype.get_texture && St.Icon.prototype.get_resource_scale);
        this._entries = new WeakMap();
        this._lru = new Set();
        this._pending = new Map();
        this._bytes = 0;
    }

    _key(actor, size = actor.icon_size) {
        if (!this.supported || !(size > 0))
            return null;
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        return `${size}:${scale}:${actor.get_resource_scale()}`;
    }

    has(actor, png, size) {
        return this._entries.get(png)?.has(this._key(actor, size)) ?? false;
    }

    lookup(actor, png, key = this._key(actor)) {
        const entry = this._entries.get(png)?.get(key);
        if (!entry)
            return null;
        this._lru.delete(entry);
        this._lru.add(entry);
        return entry.image;
    }

    get(actor, png) {
        const key = this._key(actor);
        if (!key)
            return png;
        const image = this.lookup(actor, png, key);
        if (image)
            return image;
        this._capture(actor, png, key);
        return png;
    }

    _capture(actor, png, key) {
        // A frozen notify::first-child may concern the previous image.
        // Only a new child for this request can supply the final texture.
        const previous = actor.get_first_child();
        const job = {};
        const current = () => actor.gicon === png && this._key(actor) === key;
        const stop = () => this.cancel(actor, job);
        const ready = child => {
            if (this._pending.get(actor) !== job)
                return;
            const image = child.content;
            if (current() && child === actor.get_first_child() && image instanceof St.ImageContent) {
                const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
                if (image.get_preferred_width() === actor.icon_size * scale)
                    this._insert(png, key, image);
            }
            stop();
        };

        job.added = actor.connect('notify::first-child', () => {
            const child = actor.get_first_child();
            if (!child || child === previous || child === job.child)
                return;
            if (job.child || !current())
                return stop();
            if (child.content)
                return ready(child);

            job.child = child;
            job.content = child.connect('notify::content', () => ready(child));
            job.destroyChild = child.connect('destroy', stop);
        });
        // IconBindings owns source changes and actor destruction.
        this._pending.set(actor, job);
    }

    cancel(actor, expected = null) {
        const job = this._pending.get(actor);
        if (!job || (expected && job !== expected))
            return;
        this._pending.delete(actor);
        actor.disconnect(job.added);
        if (job.child) {
            job.child.disconnect(job.content);
            job.child.disconnect(job.destroyChild);
        }
    }

    _insert(png, key, image) {
        let entries = this._entries.get(png);
        if (entries?.has(key))
            return;
        const texture = image.get_texture();
        if (!texture)
            return;
        const bytes = texture.get_width() * texture.get_height() * 4;
        if (!bytes || bytes > maxBytes)
            return;

        if (!entries) {
            entries = new Map();
            this._entries.set(png, entries);
        }
        const entry = {entries, key, image, bytes};
        entries.set(key, entry);
        this._lru.add(entry);
        this._bytes += bytes;
        while (this._lru.size > maxTextures || this._bytes > maxBytes) {
            const oldest = this._lru.values().next().value;
            this._lru.delete(oldest);
            oldest.entries.delete(oldest.key);
            this._bytes -= oldest.bytes;
        }
    }

    clear() {
        for (const actor of this._pending.keys())
            this.cancel(actor);
        this._lru.clear();
        this._entries = new WeakMap();
        this._bytes = 0;
    }
}
