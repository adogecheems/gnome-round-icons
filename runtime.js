// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {AppIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import {measure} from './outline.js';
import {compose} from './pipeline.js';
import {IconQueue} from './queue.js';

// Both packages ship this code. The first enabled extension owns the only
// hook. A compatible peer contributes a stage, never a second override.
export class IconExtension extends Extension {
    startIcons(peerId, stage) {
        this._stage = stage;
        const peer = Extension.lookupByUUID(peerId);
        if (peer?.iconPipelineV1)
            peer.iconPipelineV1.join(this);
        else
            this.takeIconOwnership([]);
    }

    takeIconOwnership(actors) {
        this.iconPipelineV1 = new IconPipeline();
        this.iconPipelineV1.start(this, actors);
    }

    disable() {
        this.iconPipelineV1?.leave(this);
        this._stage?.clear?.();
        this._stage = null;
        this.iconPipelineV1 = null;
    }
}

class IconPipeline {
    start(owner, actors) {
        this._owner = owner;
        this._actors = new Map();
        this._context = St.ThemeContext.get_for_stage(global.stage);
        this._cache = St.TextureCache.get_default();
        this._scaleSignal = this._context.connect('notify::scale-factor', () => this._refresh(true));
        this._signal = this._cache.connect('icon-theme-changed', () => this._refresh(true));
        this.join(owner);
        this._hooks = new InjectionManager();
        this._hooks.overrideMethod(Shell.App.prototype, 'create_icon_texture', original => {
            const extension = this;
            return function (...args) {
                const actor = original.apply(this, args);
                try {
                    if (extension._actors)
                        extension._track(actor, this.get_id());
                } catch (error) {
                    console.debug(`App icons: ${error.message}`);
                }
                return actor;
            };
        });
        for (const [actor, id] of actors)
            this._track(actor, id);
        const stack = [global.stage];
        while (stack.length) {
            const actor = stack.pop();
            if (actor instanceof AppIcon)
                this._track(actor.icon?.icon, actor.app?.get_id());
            else
                stack.push(...actor.get_children());
        }
    }

    join(extension) {
        const stage = extension._stage;
        this[stage.kind] = extension;
        extension.iconPipelineV1 = this;
        stage.signal = stage.settings.connect('changed', () => this._refresh(false));
        stage.systemSignal = stage.system?.connect('changed', (_settings, key) => {
            if (key === 'accent-color' || key === 'color-scheme')
                this._refresh(false);
        });
        this._reset();
    }

    _disconnect(extension) {
        const stage = extension._stage;
        stage.settings.disconnect(stage.signal);
        if (stage.systemSignal)
            stage.system.disconnect(stage.systemSignal);
        this[stage.kind] = null;
        extension.iconPipelineV1 = null;
    }

    leave(extension) {
        this._disconnect(extension);
        if (extension !== this._owner) {
            this._reset();
            return;
        }
        // Transfer the surviving stage to its own module so an unloaded
        // extension leaves no callbacks, actor references or timers behind.
        const peer = this.shape ?? this.paint;
        const tracked = [];
        if (peer) {
            this._disconnect(peer);
            for (const [actor, entry] of this._actors) {
                if (actor.gicon === (entry.replacement ?? entry.original))
                    tracked.push([actor, entry.id]);
            }
        }
        this._stop();
        peer?.takeIconOwnership(tracked);
    }

    _optionsForStages() {
        const shape = this.shape?._stage;
        const paint = this.paint?._stage;
        return {
            ...shape?.options(shape.settings),
            ...paint?.options(paint.settings, paint.system),
        };
    }

    _track(actor, id) {
        if (!(actor instanceof St.Icon) || this._actors.has(actor))
            return;
        const original = actor.gicon;
        if (!(original instanceof Gio.ThemedIcon || original instanceof Gio.FileIcon))
            return;
        const name = original.to_string();
        if (!name)
            return;
        const entry = {id, original, name, replacement: null, key: null};
        entry.signal = actor.connect('destroy', () => {
            this._queue?.remove(entry.key, actor);
            this._actors.delete(actor);
        });
        this._actors.set(actor, entry);
        this._request(actor, entry);
    }

    _refresh(themeChanged) {
        // Coalesce bursts of settings and theme events. Invalidate the old
        // generation immediately so late completions cannot change the UI.
        if (themeChanged) {
            this._queue?.dispose();
            this._queue = null;
        }
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 90, () => {
            this._timer = 0;
            const next = this._optionsForStages();
            if (!this._queue || next.diameter !== this._options.diameter) {
                this._reset();
            } else {
                this._options = next;
                for (const [actor, entry] of this._actors)
                    this._request(actor, entry);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _reset() {
        this._queue?.dispose();
        this._theme = St.IconTheme.new();
        this._options = this._optionsForStages();
        this._size = Math.min(384, Math.max(160, 128 * this._context.scale_factor));
        this._ratios = [];
        this._queue = new IconQueue(this._load.bind(this), this._apply.bind(this));
        if (this.shape && !this._options.diameter) {
            for (const name of this.shape._stage.samples) {
                const icon = new Gio.ThemedIcon({name});
                this._queue.add(name, {icon, sample: true}, null);
            }
        }
        for (const [actor, entry] of this._actors) {
            entry.key = null;
            this._request(actor, entry);
        }
    }

    _request(actor, entry) {
        const rule = this._options.overrides?.[entry.id];
        const mode = rule ?? this._options.mode;
        const force = rule === 'fit' || rule === 'crop';
        const excluded = this._options.excluded?.has(entry.id);
        const accent = excluded ? null : this._options.accent;
        const circleAccent = excluded ? null : this._options.circleAccent;
        const family = this.paint?._stage.protectFamily(entry.id);
        const key = JSON.stringify([family, mode, force, entry.name, accent, circleAccent]);
        if (entry.key === key)
            return;
        this._queue?.remove(entry.key, actor);
        entry.key = key;
        if (mode === 'keep' || (!this.shape && !accent && !circleAccent))
            this._apply(actor, null);
        else
            this._queue?.add(key, {icon: entry.original, family, mode, force, accent, circleAccent}, actor);
    }

    _apply(actor, result) {
        if (!actor) {
            if (result)
                this._ratios.push(result);
            return;
        }
        const entry = this._actors.get(actor);
        // Leave icons replaced by another extension alone, also on disable.
        if (!entry || actor.gicon !== (entry.replacement ?? entry.original))
            return;
        // St.Icon may keep the old object when two different BytesIcons
        // compare equal. Keep tracking that object for refresh and restore.
        if (entry.replacement === result || (result && entry.replacement?.equal(result)))
            return;
        entry.replacement = result;
        actor.gicon = result ?? entry.original;
    }

    _load({icon, family, sample, mode, force, accent, circleAccent}, cancel, finish) {
        const size = sample ? 64 : this._size;
        const info = this._theme.lookup_by_gicon(icon, size, St.IconLookupFlags.FORCE_SIZE);
        if (!info || ((sample || !this.shape) && info.is_symbolic())) {
            finish(null, false);
            return;
        }
        info.load_icon_async(cancel, (source, task) => {
            try {
                const pixels = source.load_icon_finish(task);
                if (cancel.is_cancelled())
                    return;
                const shape = this.shape?._stage;
                finish(sample ? measure(pixels) : compose(pixels, {
                    protectFamily: family, mode, force, size, accent, circleAccent,
                    diameter: this._options.diameter || shape?.themeDiameter(this._ratios),
                }, shape?.draw, this.paint?._stage.draw));
            } catch (error) {
                if (!cancel.is_cancelled()) {
                    console.debug(`App icons: ${error.message}`);
                    finish(null, false);
                }
            }
        });
    }

    _stop() {
        this._hooks.clear();
        this._context.disconnect(this._scaleSignal);
        this._cache.disconnect(this._signal);
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
        this._queue?.dispose();
        this._queue = null;
        for (const [actor, entry] of this._actors) {
            actor.disconnect(entry.signal);
            this._apply(actor, null);
        }
        this._actors.clear();
        this._actors = null;
        this._owner = null;
        this._context = null;
        this._options = null;
        this._theme = null;
        this._cache = null;
        this._hooks = null;
        this._ratios = null;
    }
}
