// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {AppIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import {schemaId, options, samples, themeDiameter} from './options.js';
import {render, measure, clearMask} from './render.js';

export default class RoundIcons extends Extension {
    enable() {
        this._actors = new Map();
        this._settings = this.getSettings(schemaId);
        this._context = St.ThemeContext.get_for_stage(global.stage);
        this._scaleSignal = this._context.connect('notify::scale-factor', () => this._reset());
        this._settingsSignal = this._settings.connect('changed', () => this._reset());
        this._reset();
        this._cache = St.TextureCache.get_default();
        this._signal = this._cache.connect('icon-theme-changed', () => this._reset());
        this._hooks = new InjectionManager();
        this._hooks.overrideMethod(Shell.App.prototype, 'create_icon_texture', original => {
            const extension = this;
            return function (...args) {
                const actor = original.apply(this, args);
                extension._track(actor, this.get_id());
                return actor;
            };
        });
        // Include icons already created by the overview and Dash to Dock.
        const stack = [global.stage];
        while (stack.length) {
            const actor = stack.pop();
            if (actor instanceof AppIcon)
                this._track(actor.icon?.icon, actor.app?.get_id());
            else
                stack.push(...actor.get_children());
        }
    }

    _track(actor, id) {
        if (!(actor instanceof St.Icon) || this._actors.has(actor))
            return;
        const original = actor.gicon;
        if (!(original instanceof Gio.ThemedIcon || original instanceof Gio.FileIcon))
            return;
        const entry = {id, original, replacement: null};
        entry.signal = actor.connect('destroy', () => this._actors.delete(actor));
        this._actors.set(actor, entry);
        this._queue(actor, entry);
    }

    _restore(actor, entry) {
        if (entry.replacement && actor.gicon === entry.replacement)
            actor.gicon = entry.original;
        entry.replacement = null;
    }

    _reset() {
        this._cancel?.cancel();
        this._busy = false;
        this._cancel = new Gio.Cancellable();
        this._theme = St.IconTheme.new();
        this._jobs = new Map();
        this._pending = [];
        this._options = options(this._settings);
        this._size = Math.min(384, Math.max(160, 128 * this._context.scale_factor));
        this._ratios = [];
        if (!this._options.diameter) {
            for (const name of samples)
                this._pending.push({icon: new Gio.ThemedIcon({name}), sample: true});
        }
        this._schedule();
        for (const [actor, entry] of this._actors) {
            this._restore(actor, entry);
            this._queue(actor, entry);
        }
    }

    _queue(actor, entry) {
        const rule = this._options.overrides[entry.id];
        const mode = rule ?? this._options.mode;
        const force = rule === 'fit' || rule === 'crop';
        const name = entry.original.to_string();
        const key = JSON.stringify([mode, force, name]);
        if (mode === 'keep' || !name)
            return;
        if (!this._jobs.has(key)) {
            this._jobs.set(key, {waiting: [], result: null});
            this._pending.push({key, icon: entry.original, mode, force});
            this._schedule();
        }
        const job = this._jobs.get(key);
        if (job.waiting)
            job.waiting.push(actor);
        else
            this._apply(actor, job.result);
    }

    _apply(actor, icon) {
        const entry = this._actors.get(actor);
        if (icon && entry && actor.gicon === entry.original) {
            entry.replacement = icon;
            actor.gicon = icon;
        }
    }

    // Decode one unique icon at a time and yield between conversions.
    _schedule() {
        if (this._idle || this._busy || !this._pending.length)
            return;
        this._idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idle = 0;
            this._next();
            return GLib.SOURCE_REMOVE;
        });
    }

    _next() {
        if (!this._pending.length)
            return;
        const {key, icon, sample, mode, force} = this._pending.shift();
        const cancel = this._cancel;
        this._busy = true;
        const finish = result => {
            if (cancel.is_cancelled())
                return;
            this._busy = false;
            if (sample) {
                if (result)
                    this._ratios.push(result);
                this._schedule();
                return;
            }
            const job = this._jobs.get(key);
            job.result = result;
            const waiting = job.waiting;
            job.waiting = null;
            for (const actor of waiting)
                this._apply(actor, result);
            this._schedule();
        };
        try {
            const info = this._theme.lookup_by_gicon(icon, sample ? 64 : this._size, St.IconLookupFlags.FORCE_SIZE);
            if (!info || (sample && info.is_symbolic())) {
                finish(null);
                return;
            }
            info.load_icon_async(cancel, (source, task) => {
                let result = null;
                try {
                    const pixels = source.load_icon_finish(task);
                    if (!cancel.is_cancelled())
                        result = sample ? measure(pixels) : render(pixels, {
                            mode, force, size: this._size,
                            diameter: this._options.diameter || themeDiameter(this._ratios),
                        });
                } catch (e) {
                    if (!cancel.is_cancelled())
                        console.debug(`Round Icons: ${e.message}`);
                }
                finish(result);
            });
        } catch (e) {
            console.debug(`Round Icons: ${e.message}`);
            finish(null);
        }
    }

    disable() {
        this._hooks.clear();
        this._settings.disconnect(this._settingsSignal);
        this._context.disconnect(this._scaleSignal);
        this._settings = this._context = this._options = null;
        this._cache.disconnect(this._signal);
        this._cancel.cancel();
        if (this._idle)
            GLib.Source.remove(this._idle);
        this._idle = 0;
        this._busy = false;
        for (const [actor, entry] of this._actors) {
            actor.disconnect(entry.signal);
            this._restore(actor, entry);
        }
        clearMask();
        this._actors.clear();
        this._jobs.clear();
        this._pending = [];
        this._theme = this._cache = this._hooks = this._cancel = null;
    }
}
