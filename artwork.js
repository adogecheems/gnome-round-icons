// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {artworkKey, cacheKey, DiskCache, io} from './cache.js';
import {measure} from './outline.js';
import {clearMask, renderAsync} from './render.js';
import {ArtworkWatch, SourceCache, fileKey, isInstalledIcon} from './sources.js';

// The queue owns cancellation. Each load keeps its own options until the
// last callback, so a settings change cannot retarget an older encode.
export class Artwork {
    constructor(uuid, changed) {
        const root = Gio.File.new_for_path(GLib.get_user_cache_dir());
        this._disk = new DiskCache(root.get_child(uuid));
        this._sources = new SourceCache();
        this._watch = new ArtworkWatch(ids => {
            this._theme = null;
            changed(ids);
        });
    }

    clear() {
        this._watch.clear();
        this._sources.clear();
        this._theme = null;
        clearMask();
    }

    destroy() {
        this.clear();
        this._disk.dispose();
    }

    async load(request, cancel, finish) {
        const {icon, identity, size, sample = false} = request;
        this._theme ??= St.IconTheme.new();
        const info = this._theme.lookup_by_gicon(icon, size, St.IconLookupFlags.FORCE_SIZE);
        if (!info || info.is_symbolic()) {
            finish(null, false);
            return;
        }

        const persistent = icon instanceof Gio.ThemedIcon || isInstalledIcon(icon);
        const file = await fileKey(info.get_filename(), cancel, this._watch, identity);
        if (cancel.is_cancelled())
            return;

        // A resolved theme file can be identified before decoding it.
        const art = file && `${file}:${info.get_base_size()}:${info.get_base_scale()}`;
        let input;
        let key;
        if (persistent) {
            if (art) {
                key = artworkKey(art, request);
            } else {
                // Embedded resources and large files require a pixel key.
                input = await io(info, 'load_icon', cancel);
                if (cancel.is_cancelled())
                    return;
                key = cacheKey(input, request);
            }
            const cached = await this._disk.get(key, cancel, sample);
            if (cancel.is_cancelled())
                return;
            if (cached !== undefined) {
                finish(cached);
                return;
            }
        }

        const source = art && `${size}:${art}`;
        if (source)
            input = this._sources.get(source);
        if (!input) {
            input = await io(info, 'load_icon', cancel);
            if (cancel.is_cancelled())
                return;
            if (source)
                this._sources.put(source, input);
        }

        const done = (result, valid = true) => {
            finish(result, valid);
            if (valid && key)
                this._disk.put(key, result);
        };
        if (sample)
            done(measure(input));
        else
            renderAsync(input, request, cancel, done);
    }
}
