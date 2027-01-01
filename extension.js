// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Artwork} from './artwork.js';
import {IconBindings} from './bindings.js';
import {shapeKey} from './cache.js';
import {createLocations} from './locations.js';
import {options, samples, themeDiameter} from './options.js';
import {IconQueue} from './queue.js';
import {iconKey} from './sources.js';
import {Textures} from './textures.js';

export default class RoundIcons extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._context = St.ThemeContext.get_for_stage(global.stage);
        this._artwork = new Artwork(this.uuid, ids => this._artworkChanged(ids));
        this._queue = new IconQueue(this._artwork.load.bind(this._artwork), this._deliver.bind(this));
        this._icons = new IconBindings(this._queue, new Textures(), this._request.bind(this));
        this._settings.connectObject('changed', this._settingsChanged.bind(this), this);
        const reload = () => this._reload(true);
        this._context.connectObject('notify::scale-factor', reload, this);
        St.TextureCache.get_default().connectObject('icon-theme-changed', reload, this);
        this._locations = createLocations(this._icons);
        // One rollback path for partially installed hooks and widgets.
        try {
            this._reset();
            this._locations.start();
        } catch (error) {
            this.disable();
            throw error;
        }
    }

    disable() {
        this._cancelReload();
        this._settings.disconnectObject(this);
        this._context.disconnectObject(this);
        St.TextureCache.get_default().disconnectObject(this);
        this._locations.clear();
        this._locations = null;
        this._queue.dispose();
        this._icons.destroy();
        this._artwork.destroy();
        this._icons = null;
        this._queue = null;
        this._artwork = null;
        this._settings = null;
        this._context = null;
        this._options = null;
        this._ratios = null;
    }

    _cancelReload() {
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
    }

    _reload(themeChanged = false) {
        this._cancelReload();
        this._icons.invalidatePreviews();
        if (themeChanged) {
            this._queue.clear();
            this._artwork.clear();
            this._icons.textures.clear();
        } else {
            this._queue.cancelPending();
        }
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 90, () => {
            this._timer = 0;
            this._reset();
            return GLib.SOURCE_REMOVE;
        });
    }

    _artworkChanged(ids) {
        if (this._options.diameter || ![...ids].some(id => id.startsWith('measure:'))) {
            this._icons.artworkChanged(ids);
            return;
        }
        // A single calibration source can change without moving the median.
        this._queue.invalidate(ids);
        this._icons.invalidatePreviews(entry => ids.has(entry.identity));
        if (!this._timer)
            this._reset();
    }

    _settingsChanged() {
        const next = options(this._settings);
        const previous = this._options;
        if (this._timer || next.diameter !== previous.diameter) {
            this._reload();
            return;
        }
        this._options = next;
        this._icons.refresh(({id}) => {
            const rule = next.overrides[id];
            const old = previous.overrides[id];
            // Per-app fit and crop force conversion, even for existing circles.
            return (rule ?? next.mode) !== (old ?? previous.mode) ||
                (rule !== old && (rule ?? old) !== 'auto');
        });
    }

    _reset() {
        this._options = options(this._settings);
        this._size = Math.min(384, Math.max(160, 128 * this._context.scale_factor));
        this._pendingSamples = this._options.diameter ? 0 : samples.length;
        if (!this._pendingSamples) {
            this._diameter = this._options.diameter;
            this._icons.refresh();
            return;
        }

        // Count before enqueueing. All samples may finish synchronously
        // when the user returns to automatic sizing.
        this._ratios = [];
        for (const name of samples) {
            const icon = new Gio.ThemedIcon({name});
            const identity = 'measure:' + iconKey(icon);
            this._queue.add(identity, {icon, identity, sample: true, size: 64}, null);
        }
    }

    _deliver(target, result, cacheable) {
        if (target) {
            this._icons.deliver(target, result, cacheable);
            return;
        }
        if (result)
            this._ratios.push(result);
        if (--this._pendingSamples === 0) {
            const diameter = themeDiameter(this._ratios);
            if (diameter !== this._diameter)
                this._icons.invalidatePreviews();
            this._diameter = diameter;
            this._icons.refresh();
        }
    }

    _request(entry) {
        if (this._timer || this._pendingSamples)
            return;
        const icon = entry.original;
        const identity = iconKey(icon);
        const rule = this._options.overrides[entry.id];
        const mode = rule ?? this._options.mode;
        if (!identity || mode === 'keep') {
            this._icons.submit(entry);
            return;
        }
        const request = {
            icon, identity, mode,
            force: rule === 'fit' || rule === 'crop',
            size: this._size, diameter: this._diameter,
        };
        this._icons.submit(entry, shapeKey(request) + ':' + identity, request);
    }
}
