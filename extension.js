// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {AppIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as Preview from 'resource:///org/gnome/shell/ui/windowPreview.js';
import * as Search from 'resource:///org/gnome/shell/ui/search.js';
import {schemaId, options, samples, themeDiameter} from './options.js';
import {renderAsync, clearMask} from './render.js';
import {measure} from './outline.js';
import {IconQueue} from './queue.js';
import {ArtworkWatch, SourceCache, iconKey, fileKey, isInstalledIcon} from './sources.js';
import {shapeKey, artworkKey, cacheKey, DiskCache} from './cache.js';

export default class RoundIcons extends Extension {
    enable() {
        this._settings = this.getSettings(schemaId);
        this._actors = new Map();
        this._context = St.ThemeContext.get_for_stage(global.stage);
        this._cache = St.TextureCache.get_default();
        this._sources = new SourceCache();
        this._disk = new DiskCache(Gio.File.new_for_path(GLib.get_user_cache_dir()).get_child(this.uuid));
        this._watch = new ArtworkWatch(ids => this._invalidate(ids));
        this._settingsSignal = this._settings.connect('changed', () => this._settingsChanged());
        this._scaleSignal = this._context.connect('notify::scale-factor', () => this._refresh());
        this._signal = this._cache.connect('icon-theme-changed', () => this._refresh());
        this._reset();
        this._hooks = new InjectionManager();
        const extension = this;
        // Preserve the real actor, its size, drag coordinates and animations.
        this._hooks.overrideMethod(Shell.App.prototype, 'create_icon_texture', original =>
            function (...args) {
                const actor = original.apply(this, args);
                try {
                    extension._track(actor, this.get_id());
                } catch (error) {
                    console.debug(`Round Icons: ${error.message}`);
                }
                return actor;
            });
        // This switcher replaces the child without destroying the previous one.
        if (typeof AltTab.AppIcon?.prototype.set_size === 'function') {
            this._hooks.overrideMethod(AltTab.AppIcon.prototype, 'set_size', original =>
                function (...args) {
                    const old = this.icon;
                    const result = original.apply(this, args);
                    if (old && old !== this.icon)
                        extension._release(old);
                    return result;
                });
        }
        // Include existing icons on re-enable. Avoid search thumbnails,
        // window clones, status indicators and unrelated St.Icon instances.
        const stack = [global.stage];
        while (stack.length) {
            const actor = stack.pop();
            if (actor instanceof AppIcon)
                this._track(actor.icon?.icon, actor.app?.get_id());
            else if (AltTab.AppIcon && actor instanceof AltTab.AppIcon)
                this._track(actor.icon, actor.app?.get_id());
            else if (AltTab.WindowIcon && actor instanceof AltTab.WindowIcon) {
                for (const icon of actor._icon?.get_children() ?? [])
                    this._track(icon, actor.app?.get_id());
            } else if (Preview.WindowPreview && actor instanceof Preview.WindowPreview) {
                const app = actor.metaWindow && Shell.WindowTracker.get_default().get_window_app(actor.metaWindow);
                this._track(actor._icon, app?.get_id());
            } else if (Search.GridSearchResult && actor instanceof Search.GridSearchResult &&
                actor.provider?.id === 'applications' && actor.metaInfo?.id?.endsWith('.desktop')) {
                this._track(actor.icon?.icon, actor.metaInfo.id);
            } else {
                if (actor.view?._orderedItems && actor.icon?.icon instanceof St.Widget) {
                    const apps = actor.view._orderedItems;
                    for (const [i, bin] of actor.icon.icon.get_children().entries()) {
                        if (bin instanceof St.Bin)
                            this._track(bin.child, apps[i]?.app?.get_id());
                    }
                }
                stack.push(...actor.get_children());
            }
        }
    }

    _track(actor, id) {
        if (!id || !(actor instanceof St.Icon) || !this._actors || this._actors.has(actor))
            return;
        const original = actor.gicon;
        const identity = iconKey(original);
        if (!identity)
            return;
        const entry = {id, original, identity, replacement: null, key: null};
        entry.changed = actor.connect('notify::gicon', () => {
            const current = actor.gicon;
            if (current && (entry.replacement ?? entry.original)?.equal(current))
                return;
            this._queue?.remove(entry.key, actor);
            entry.key = null;
            entry.original = current;
            entry.identity = iconKey(current);
            entry.replacement = null;
            this._request(actor, entry);
        });
        entry.destroy = actor.connect('destroy', () => {
            this._queue?.remove(entry.key, actor);
            this._actors.delete(actor);
        });
        this._actors.set(actor, entry);
        this._request(actor, entry);
    }

    _release(actor) {
        const entry = this._actors?.get(actor);
        if (!entry)
            return;
        this._actors.delete(actor);
        this._queue?.remove(entry.key, actor);
        actor.disconnect(entry.changed);
        actor.disconnect(entry.destroy);
        if (entry.replacement && actor.gicon && entry.replacement.equal(actor.gicon))
            actor.gicon = entry.original;
    }

    _invalidate(ids) {
        if (!this._queue)
            return;
        if (!this._options.diameter && [...ids].some(id => id.startsWith('measure:'))) {
            this._refresh();
            return;
        }
        this._queue.invalidate(ids);
        this._theme = St.IconTheme.new();
        for (const [actor, entry] of this._actors) {
            if (ids.has(entry.identity)) {
                entry.key = null;
                this._request(actor, entry);
            }
        }
    }

    _settingsChanged() {
        const next = options(this._settings);
        if (this._timer || next.diameter !== this._options.diameter) {
            this._refresh(false);
            return;
        }
        const previous = this._options;
        this._options = next;
        for (const [actor, entry] of this._actors) {
            if (previous.mode !== next.mode || previous.overrides[entry.id] !== next.overrides[entry.id])
                this._request(actor, entry);
        }
    }

    _refresh(themeChanged = true) {
        if (themeChanged) {
            this._queue?.dispose();
            this._queue = null;
            this._theme = null;
            this._watch.clear();
            this._sources.clear();
        } else {
            this._queue?.cancelPending();
        }
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 90, () => {
            this._timer = 0;
            this._reset();
            return GLib.SOURCE_REMOVE;
        });
    }

    _reset() {
        this._options = options(this._settings);
        this._theme ??= St.IconTheme.new();
        this._size = Math.min(384, Math.max(160, 128 * this._context.scale_factor));
        this._queue ??= new IconQueue(this._load.bind(this), this._apply.bind(this), {concurrency: 2});
        this._ratios = [];
        this._pendingSamples = this._options.diameter ? 0 : samples.length;
        if (!this._pendingSamples) {
            this._ready();
            return;
        }
        // A warm cache may complete synchronously. Count every sample,
        // including missing icons and timeouts, before committing a diameter.
        for (const name of samples) {
            const icon = new Gio.ThemedIcon({name});
            // A theme can provide different files for the 64px sample and
            // the app artwork. Monitor both without overwriting either path.
            const identity = 'measure:' + iconKey(icon);
            this._queue.add(identity, {icon, identity, sample: true, size: 64}, null, identity);
        }
    }

    _ready() {
        this._diameter = this._options.diameter || themeDiameter(this._ratios);
        for (const [actor, entry] of this._actors) {
            entry.key = null;
            this._request(actor, entry);
        }
    }

    _request(actor, entry) {
        if (this._timer || this._pendingSamples || !this._queue || !entry.identity)
            return;
        const rule = this._options.overrides[entry.id];
        const mode = rule ?? this._options.mode;
        const request = {icon: entry.original, identity: entry.identity, mode,
            force: rule === 'fit' || rule === 'crop', size: this._size, diameter: this._diameter};
        const key = shapeKey(request) + ':' + entry.identity;
        if (entry.key === key)
            return;
        this._queue.remove(entry.key, actor);
        entry.key = key;
        if (mode === 'keep')
            this._apply(actor, null);
        else
            this._queue.add(key, request, actor, entry.identity);
    }

    _apply(actor, result) {
        if (!actor) {
            if (result)
                this._ratios.push(result);
            if (--this._pendingSamples === 0)
                this._ready();
            return;
        }
        const entry = this._actors.get(actor);
        if (!entry || !actor.gicon || !(entry.replacement ?? entry.original)?.equal(actor.gicon))
            return;
        if (entry.replacement === result || (result && entry.replacement?.equal(result)))
            return;
        entry.replacement = result;
        actor.gicon = result ?? entry.original;
    }

    async _load(request, cancel, finish) {
        const {icon, identity, size, sample = false} = request;
        const disk = this._disk, sources = this._sources;
        try {
            const info = this._theme.lookup_by_gicon(icon, size, St.IconLookupFlags.FORCE_SIZE);
            if (!info || info.is_symbolic()) {
                finish(null, false);
                return;
            }
            const path = info.get_filename?.();
            if (path)
                this._watch.track(path, identity);
            const persistent = icon instanceof Gio.ThemedIcon || isInstalledIcon(icon);
            let art = await fileKey(path, cancel, this._watch, identity);
            if (cancel.is_cancelled())
                return;
            if (art)
                art += `:${info.get_base_size?.() ?? 0}:${info.get_base_scale?.() ?? 1}`;
            let key = persistent && art ? artworkKey(art, request) : null;
            if (key) {
                const cached = await disk.get(key, cancel, sample);
                if (cancel.is_cancelled())
                    return;
                if (cached !== undefined) {
                    finish(cached);
                    return;
                }
            }
            // Raw pixels can be reused across modes and diameters, even
            // for local launchers whose contents must stay off disk.
            const sourceKey = art ? size + ':' + art : null;
            let input = sourceKey && sources.get(sourceKey);
            if (!input) {
                input = await new Promise((resolve, reject) =>
                    info.load_icon_async(cancel, (source, task) => {
                        try {
                            resolve(source.load_icon_finish(task));
                        } catch (error) {
                            reject(error);
                        }
                    }));
                if (cancel.is_cancelled())
                    return;
                if (sourceKey)
                    sources.put(sourceKey, input);
            }
            if (persistent && !key) {
                key = cacheKey(input, request);
                const cached = await disk.get(key, cancel, sample);
                if (cancel.is_cancelled())
                    return;
                if (cached !== undefined) {
                    finish(cached);
                    return;
                }
            }
            const done = (result, valid = true) => {
                finish(result, valid);
                if (key && valid && !cancel.is_cancelled())
                    disk.put(key, result);
            };
            if (sample)
                done(measure(input));
            else
                renderAsync(input, request, cancel, done);
        } catch (error) {
            if (!cancel.is_cancelled()) {
                console.debug(`Round Icons: ${error.message}`);
                finish(null, false);
            }
        }
    }

    disable() {
        this._settings.disconnect(this._settingsSignal);
        this._hooks.clear();
        this._context.disconnect(this._scaleSignal);
        this._cache.disconnect(this._signal);
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
        this._queue?.dispose();
        this._queue = null;
        this._watch.clear();
        this._watch = null;
        this._disk.dispose();
        this._disk = null;
        this._sources.clear();
        this._sources = null;
        for (const actor of this._actors.keys())
            this._release(actor);
        this._actors = null;
        this._settings = null;
        clearMask();
        this._context = null;
        this._options = null;
        this._theme = null;
        this._cache = null;
        this._hooks = null;
        this._ratios = null;
    }
}
