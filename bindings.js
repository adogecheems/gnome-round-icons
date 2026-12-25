// SPDX-License-Identifier: GPL-2.0-or-later
import {isAppIcon} from './sources.js';

const previewLimit = 128;
const same = (a, b) => a === b || !!(a && b && a.equal(b));

export class IconBindings {
    constructor(queue, textures, request) {
        this._queue = queue;
        this._request = request;
        this.entries = new Map();
        this.textures = textures;
        this._index = new Map();
    }

    originalIcon(actor) {
        return this.entries.get(actor)?.original ?? actor.gicon;
    }

    track(actor, id, previews) {
        if (this.entries.has(actor))
            return;
        const original = actor.gicon;
        if (!isAppIcon(original))
            return;

        const entry = {actor, id, previews, original, value: original, displayed: original};
        this.entries.set(actor, entry);
        entry.changed = actor.connect('notify::gicon', () => {
            const icon = actor.gicon;
            if (same(icon, entry.displayed))
                return;
            // A dynamic replacement must never seed the application's static preview.
            this.textures.cancel(actor);
            entry.dynamic = true;
            entry.original = entry.value = entry.displayed = icon;
            this._refresh(entry);
        });
        entry.destroy = actor.connect('destroy', () => this.release(actor, false));

        if (!previews) {
            this._request(entry, original);
        } else if (!this._reuse(entry)) {
            previews.schedule(actor, () => {
                if (this.entries.get(actor) === entry && !this._reuse(entry))
                    this._request(entry, entry.original);
            });
        }
    }

    _refresh(entry) {
        if (!entry.previews?.has(entry.actor))
            this._request(entry, entry.original);
    }

    refresh(matches = null) {
        for (const entry of this.entries.values()) {
            if (!matches || matches(entry))
                this._refresh(entry);
        }
    }

    submit(entry, key = null, request = null) {
        if (entry.target)
            this._queue.remove(entry.target.key, entry.target);
        entry.identity = request?.identity;
        if (!request) {
            entry.target = null;
            this._display(entry, entry.original);
            this._remember(entry, false);
            return;
        }
        // A cache hit can deliver synchronously. Each request has its own
        // target, even if a replacement happens to use the same key.
        entry.target = {actor: entry.actor, key};
        this._queue.add(key, request, entry.target, request.identity);
    }

    deliver(target, result, cacheable) {
        const entry = this.entries.get(target.actor);
        if (entry?.target !== target)
            return;
        entry.target = null;
        if (this._display(entry, result ?? entry.original) && this.entries.get(target.actor) === entry)
            this._remember(entry, cacheable);
    }

    _display(entry, value, resizing = false) {
        const {actor, displayed, original} = entry;
        // A frozen notify::gicon can hide a newer application-provided icon.
        if (!same(actor.gicon, displayed))
            return false;
        if (!resizing && same(entry.value, value))
            return true;
        this.textures.cancel(actor);
        const rounded = value !== original;
        if (rounded && this.textures.supported)
            this._watchSize(entry);
        entry.value = value;
        entry.displayed = rounded ? this.textures.get(actor, value) : original;
        if (!same(displayed, entry.displayed))
            actor.gicon = entry.displayed;
        return true;
    }

    _watchSize(entry) {
        if (entry.sizeChanged)
            return;
        const resize = () => this._display(entry, entry.value, true);
        entry.sizeChanged = entry.actor.connect('notify::icon-size', resize);
        entry.scaleChanged = entry.actor.connect('resource-scale-changed', resize);
    }

    canResize(actor, size, source) {
        // A pending PNG can report its previous natural size during layout.
        const entry = this.entries.get(actor);
        return !!(entry && source && same(entry.original, source) &&
            same(actor.gicon, entry.displayed) && this.textures.has(actor, entry.value, size));
    }

    _remember(entry, cacheable) {
        const {id, original, value, identity} = entry;
        if (entry.dynamic || !this.textures.supported)
            return;
        const previous = this._index.get(id);
        if (!cacheable) {
            if (previous && same(original, previous.original))
                this._index.delete(id);
            return;
        }
        if (previous?.value?.deref() === value && same(previous.original, original))
            return;
        if (!previous && this._index.size >= previewLimit)
            this._index.delete(this._index.keys().next().value);
        // Keeping an existing circle is a completed decision too.
        this._index.set(id, {original, identity, value: value === original ? null : new WeakRef(value)});
    }

    _reuse(entry) {
        const {original, actor} = entry;
        const saved = this._index.get(entry.id);
        if (entry.dynamic || !saved || !same(original, saved.original) || !same(actor.gicon, original))
            return false;
        if (!saved.value) {
            entry.identity = saved.identity;
            return true;
        }
        const value = saved.value.deref();
        if (!value)
            return false;
        const image = this.textures.lookup(actor, value);
        if (!image)
            return false;
        this._watchSize(entry);
        entry.identity = saved.identity;
        entry.value = value;
        entry.displayed = image;
        actor.gicon = image;
        return true;
    }

    invalidatePreviews() {
        this._index.clear();
    }

    artworkChanged(ids) {
        this.invalidatePreviews();
        this._queue.invalidate(ids);
        this.refresh(entry => ids.has(entry.identity));
    }

    release(actor, restore = true) {
        const entry = this.entries.get(actor);
        if (!entry)
            return;
        this.entries.delete(actor);
        entry.previews?.cancel(actor);
        if (entry.target)
            this._queue.remove(entry.target.key, entry.target);
        this.textures.cancel(actor);
        actor.disconnect(entry.changed);
        actor.disconnect(entry.destroy);
        if (entry.sizeChanged) {
            actor.disconnect(entry.sizeChanged);
            actor.disconnect(entry.scaleChanged);
        }
        if (restore && !same(entry.displayed, entry.original) && same(actor.gicon, entry.displayed))
            actor.gicon = entry.original;
    }

    destroy() {
        for (const actor of this.entries.keys())
            this.release(actor);
        this.textures.clear();
        this.invalidatePreviews();
    }
}
