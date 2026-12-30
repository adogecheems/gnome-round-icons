// SPDX-License-Identifier: GPL-2.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {BaseIcon} from 'resource:///org/gnome/shell/ui/iconGrid.js';
import {GridSearchResult, GridSearchResults, ListSearchResults} from 'resource:///org/gnome/shell/ui/search.js';
import {WindowPreview} from 'resource:///org/gnome/shell/ui/windowPreview.js';
import {AppIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import {WorkspaceLayout} from 'resource:///org/gnome/shell/ui/workspace.js';

function hookedMethods() {
    return [BaseIcon.prototype._createIconTexture, AppIcon.prototype.getDragActor,
        AltTab.WindowIcon.prototype._createAppIcon, AltTab.AppIcon.prototype.set_size,
        WorkspaceLayout.prototype.addWindow];
}

function untouchedMethods() {
    return [BaseIcon.prototype.setIconSize, WindowPreview.prototype._init,
        GridSearchResult.prototype._init, ListSearchResults.prototype._init,
        AltTab.WindowIcon.prototype._init];
}

function checkSearch(app, entries) {
    const stack = [global.stage];
    while (stack.length) {
        const actor = stack.pop();
        if (!(actor instanceof GridSearchResults)) {
            stack.push(...actor.get_children());
            continue;
        }

        const results = new ListSearchResults({appInfo: app.get_app_info()}, {});
        results.hide();
        actor.get_parent().add_child(results);
        const icon = results.providerInfo.get_child().get_first_child();
        if (!entries.has(icon))
            throw new Error('Missed a new search provider');
        results.destroy();
        if (entries.has(icon))
            throw new Error('Retained a removed search provider');
        return;
    }
    throw new Error('Missing built-in applications provider');
}

async function until(ready, message) {
    for (let i = 0; i < 150; i++) {
        if (ready())
            return;
        await new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        }));
    }
    throw new Error(message);
}

// Check the alpha silhouette, not just whether a replacement PNG appeared.
function checkCircle(icon, inset = null) {
    const stream = Gio.MemoryInputStream.new_from_bytes(icon.get_bytes());
    const image = GdkPixbuf.Pixbuf.new_from_stream(stream, null);
    const {width, height, rowstride} = image;
    stream.close(null);
    const pixels = image.get_pixels();
    const alpha = (x, y) => pixels[Math.floor(y * height) * rowstride + Math.floor(x * width) * 4 + 3];
    if (!image.has_alpha || width !== height || alpha(.1, .1) || alpha(.9, .9) ||
        alpha(.5, .5) !== 255 || alpha(.5, .2) !== 255 || alpha(.2, .5) !== 255)
        throw new Error('Expected a transparent rim and solid center');
    if (inset !== null && (alpha(.5, .1) === 0) !== inset)
        throw new Error('Incorrect diameter after changing settings');
}

function checkLifetimes(app, extension) {
    const checkReleased = actor => {
        if (extension._icons.entries.has(actor) || extension._icons.textures._pending.has(actor) ||
            [...extension._queue._jobs.values()].some(job =>
                [...job.targets].some(target => target?.actor === actor)))
            throw new Error('Retained a detached or temporary icon');
    };

    // Docks may sample an icon and discard it without calling destroy().
    const original = app.get_app_info().get_icon();
    for (let i = 0; i < 16; i++) {
        const sample = app.create_icon_texture(16);
        checkReleased(sample);
        if (!original.equal(sample.gicon))
            throw new Error('Modified a temporary icon');
    }

    // set_size replaces its child without destroying the previous one.
    // Destroy the final child before it has a chance to load its texture.
    const switcher = new AltTab.AppIcon(app);
    switcher.set_size(51);
    const old = switcher.icon;
    if (!extension._icons.entries.has(old))
        throw new Error('Missing application switcher icon');
    switcher.set_size(53);
    checkReleased(old);
    const last = switcher.icon;
    if (!extension._icons.entries.has(last))
        throw new Error('Missing replacement switcher icon');
    switcher.destroy();
    checkReleased(last);
}

// A display effect may replace the child's content after Shell has loaded it.
// The reusable texture must be the one that belonged to the rounded PNG.
async function checkCaptureOrder(bindings, id, original, png, otherImage) {
    const actor = new St.Icon({gicon: original, icon_size: 71});
    global.stage.add_child(actor);
    let loaded;
    actor.connect_after('notify::first-child', () => {
        const child = actor.get_first_child();
        if (!child || actor.gicon !== png)
            return;
        const replace = () => {
            if (loaded || !(child.content instanceof St.ImageContent))
                return;
            loaded = child.content;
            child.content = otherImage;
        };
        child.connect_after('notify::content', replace);
        replace();
    });
    try {
        bindings.track(actor, id);
        await until(() => loaded, 'Display effect did not see the loaded PNG');
        if (bindings.textures.lookup(actor, png) !== loaded || loaded === otherImage)
            throw new Error('Cached a display effect instead of the original texture');
    } finally {
        actor.destroy();
    }
}

export default class Probe extends Extension {
    enable() {
        this._run().then(() => console.log('ROUND_PASS provider, hook scope, shape, reuse, textures, lifetime, grid, drag, overrides, diameter, sources, disable'),
            error => console.error('ROUND_FAIL', error.message, error.stack));
    }

    async _run() {
        if (GLib.getenv('GSETTINGS_BACKEND') !== 'keyfile' ||
            GLib.getenv('ROUND_TEST_HOME') !== GLib.get_home_dir())
            throw new Error('Run only in the private session created by tests/shell/run.sh');
        const uuid = 'round-icons@gnome.mmoe.work';
        const originalMethods = untouchedMethods();
        const before = hookedMethods();
        const symbols = Object.getOwnPropertySymbols(BaseIcon.prototype);
        const id = 'RoundFixture.desktop';
        const app = Shell.AppSystem.get_default().lookup_app(id);
        const settings = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.round-icons'});
        const original = app.get_app_info().get_icon();
        this._item = new AppIcon(app, {isDraggable: false});
        global.stage.add_child(this._item);
        const base = this._item.icon;
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        base.setIconSize(96);
        await until(() => base.icon?.gicon instanceof Gio.BytesIcon && base.icon.mapped,
            'Missing rounded fixture');
        const first = base.icon.gicon;
        checkCircle(first);
        if (hookedMethods().some((method, i) => method === before[i]) ||
            untouchedMethods().some((method, i) => method !== originalMethods[i]))
            throw new Error('Unexpected Shell hook scope');
        if (Object.getOwnPropertySymbols(BaseIcon.prototype).some(key => !symbols.includes(key)))
            throw new Error('Found extra state on the Shell prototype');
        const extension = Main.extensionManager.lookup(uuid).stateObj;
        const {textures, entries: actors} = extension._icons;
        const reused = actor => actor.gicon === first ||
            actor.gicon === textures._entries.get(first)?.get(textures._key(actor))?.image;
        const canCache = St.Icon.find_property('first-child') && base.icon.get_resource_scale;
        if (canCache) {
            const ready = () => !textures._pending.has(base.icon) &&
                base.icon.get_first_child()?.content instanceof St.ImageContent;
            await until(ready, 'The original texture never finished loading');
        }
        const initial = base.icon;
        const image = initial.get_first_child()?.content;
        const add = extension._queue.add;
        let submitted = false;
        extension._queue.add = function (...args) {
            if (args[2]?.actor === base.icon)
                submitted = true;
            return add.apply(this, args);
        };
        try {
            extension._icons.refresh();
        } finally {
            extension._queue.add = add;
        }
        if (submitted || base.icon.gicon !== first)
            throw new Error('Unchanged fixture submitted again or replaced');
        if (canCache)
            await checkCaptureOrder(extension._icons, id, original, first, image);
        base.update();
        if (actors.has(initial) || textures._pending.has(initial))
            throw new Error('Retained the old grid icon');
        if (!reused(base.icon))
            throw new Error('Same-size update discarded the cached result');
        if (canCache && (!image.get_texture() || base.icon.gicon !== image ||
            base.icon.get_first_child()?.content?.get_texture() !== image.get_texture()))
            throw new Error('Same-size update did not immediately reuse the GPU texture');
        checkLifetimes(app, extension);
        checkSearch(app, actors);

        // The layout manager tries several sizes without waiting for a frame.
        for (const size of [64, 48, 32, 24, 16, 96, 64]) {
            base.setIconSize(size);
            const bounds = base._iconBin.child.get_preferred_size();
            if (!reused(base.icon) || bounds.some(n => n !== size * scale))
                throw new Error(`Expected immediate reuse at ${size * scale}, got ${bounds}`);
        }
        if (canCache) {
            const small = base.icon;
            await until(() => textures.has(small, first, 64), 'Missing small texture');
            for (const size of [96, 64]) {
                base.setIconSize(size);
                if (base.icon !== small || !(base.icon.gicon instanceof St.ImageContent) ||
                    base._iconBin.child.get_preferred_size().some(n => n !== size * scale))
                    throw new Error('Failed to resize the cached icon in place');
            }
        }
        const source = this._item.getDragActorSource();
        await until(() => source.mapped && source.get_transformed_position().every(Number.isFinite) &&
            source.get_transformed_size().every(n => n > 0), 'Drag source has no stage coordinates');
        this._item._showFolderPreview();
        await until(() => source.scale_x < 1 && source.scale_y < 1, 'Folder preview failed');
        this._item._hideFolderPreview();
        await until(() => source.scale_x === 1 && source.scale_y === 1, 'Folder preview did not recover');

        settings.set_value('overrides', new GLib.Variant('a{ss}', {[id]: 'keep'}));
        await until(() => original.equal(base.icon.gicon), 'Exclusion did not restore source');
        settings.reset('overrides');
        await until(() => reused(base.icon), 'Re-enabling failed to restore shape');
        settings.set_boolean('auto-size', false);
        for (const diameter of [70, 100]) {
            const previous = base.icon.gicon;
            settings.set_int('diameter', diameter);
            await until(() => base.icon.gicon instanceof Gio.BytesIcon && !previous.equal(base.icon.gicon),
                'Old cache entry survived a diameter change');
            checkCircle(base.icon.gicon, diameter === 70);
        }

        // The shell can update the GIcon in place. Restore the newest
        // source on disable, but leave another extension's bytes alone.
        const green = Gio.ThemedIcon.new('round-fixture-green');
        const file = original.get_file();
        const red = Gio.FileIcon.new(file.get_parent().get_child('red.svg'));
        const external = Gio.BytesIcon.new(new GLib.Bytes(GLib.file_get_contents(file.get_path())[1]));
        this._file = this._item.getDragActor();
        this._foreign = this._item.getDragActor();
        base.icon.gicon = green;
        this._file.gicon = red;
        this._foreign.gicon = external;
        const changed = icon => icon instanceof Gio.BytesIcon && !first.equal(icon);
        await until(() => changed(base.icon.gicon) && changed(this._file.gicon) &&
            !base.icon.gicon.equal(this._file.gicon), 'Changed icon sources were not processed');
        checkCircle(base.icon.gicon);
        checkCircle(this._file.gicon);
        if (!this._foreign.gicon.equal(external))
            throw new Error('An externally supplied BytesIcon was modified');
        Main.extensionManager.disableExtension(uuid);
        await until(() => green.equal(base.icon.gicon) && red.equal(this._file.gicon) &&
            external.equal(this._foreign.gicon), 'Disabling failed to restore the latest sources');
        if (untouchedMethods().some((method, i) => method !== originalMethods[i]))
            throw new Error('An unrelated Shell method was overridden');
        if (hookedMethods().some((method, i) => method !== before[i]))
            throw new Error('Shell methods were not restored on disable');
        if (actors.size || textures._pending.size || textures._lru.size || textures._bytes)
            throw new Error('Disabling retained actors or texture cache entries');
    }

    disable() {
        this._item?.destroy();
        this._file?.destroy();
        this._foreign?.destroy();
        this._item = null;
    }
}
