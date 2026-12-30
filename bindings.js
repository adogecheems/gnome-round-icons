// SPDX-License-Identifier: GPL-2.0-or-later
import {isAppIcon} from './sources.js';

const indexLimit = 128;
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

        // All locations can reuse a finished decision before the first paint.
        if (this._reuse(entry))
            return;
        if (!previews) {
            this._request(entry, original);
        } else {
            previews.schedule(actor, () => {
                if (this.entries.get(actor) === entry && !this._reuse(entry))
                    this._request(entry, entry.original);
            });
        }
    }

    _refresh(entry) {
        // Detach before requesting. Theme calibration may defer the new
        // request, and a late completion must not restore the old result.
        if (entry.target) {
            this._queue.remove(entry.target.key, entry.target);
            entry.target = null;
        }
        if (!entry.previews?.has(entry.actor) && !this._reuse(entry))
            this._request(entry, entry.original);
    }

    refresh(matches = null) {
        if (matches)
            this.invalidatePreviews(matches);
        for (const entry of this.entries.values()) {
            if (!matches || matches(entry))
                this._refresh(entry);
        }
    }

    submit(entry, key = null, request = null) {
        entry.identity = request?.identity;
        if (!request) {
            if (this._display(entry, entry.original))
                this._remember(entry, true);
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
        if (entry.value !== original)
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
        const resize = () => {
            if (entry.value !== entry.original)
                this._display(entry, entry.value, true);
        };
        entry.sizeChanged = entry.actor.connect('notify::icon-size', resize);
        entry.scaleChanged = entry.actor.connect('resource-scale-changed', resize);
    }

    canResize(actor, size, source) {
        const entry = this.entries.get(actor);
        if (!entry || entry.dynamic || entry.target || !same(entry.original, source) ||
            !same(actor.gicon, entry.displayed))
            return false;
        // A completed keep decision leaves sizing entirely to St.Icon.
        // A pending PNG can still report its previous size during layout.
        if (entry.value === entry.original) {
            const saved = this._index.get(entry.id);
            return saved?.value === null && same(saved.original, source);
        }
        return this.textures.has(actor, entry.value, size);
    }

    _remember(entry, cacheable) {
        const {id, original, value, identity} = entry;
        if (entry.dynamic)
            return;
        const previous = this._index.get(id);
        if (!cacheable) {
            if (previous && same(original, previous.original))
                this._index.delete(id);
            return;
        }
        const keep = value === original;
        if (previous && previous.identity === identity && same(previous.original, original) &&
            (keep ? !previous.value : previous.value?.deref() === value))
            return;
        if (!previous && this._index.size >= indexLimit)
            this._index.delete(this._index.keys().next().value);
        // Keeping an existing circle is a completed decision too.
        this._index.set(id, {id, original, identity, value: keep ? null : new WeakRef(value)});
    }

    _reuse(entry) {
        const saved = this._index.get(entry.id);
        if (!saved || entry.dynamic || !same(entry.original, saved.original))
            return false;
        // A new size can use the cached PNG while St loads its own texture.
        const value = saved.value ? saved.value.deref() : entry.original;
        if (!value)
            return false;
        entry.identity = saved.identity;
        return this._display(entry, value);
    }

    invalidatePreviews(matches = null) {
        if (!matches) {
            this._index.clear();
            return;
        }
        for (const [id, saved] of this._index) {
            if (matches(saved))
                this._index.delete(id);
        }
    }

    artworkChanged(ids) {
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
