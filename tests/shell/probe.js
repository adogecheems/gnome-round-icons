// SPDX-License-Identifier: GPL-2.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {AppIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';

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

export default class Probe extends Extension {
    enable() {
        this._run().then(() => console.log('ROUND_PASS shape, reuse, grid, drag, overrides, diameter, sources, disable'),
            error => console.error('ROUND_FAIL', error.message, error.stack));
    }

    async _run() {
        if (GLib.getenv('GSETTINGS_BACKEND') !== 'keyfile' ||
            GLib.getenv('ROUND_TEST_HOME') !== GLib.get_home_dir())
            throw new Error('Run only in the private session created by tests/shell/run.sh');
        const uuid = 'round-icons@gnome.mmoe.work';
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
        base.update();
        if (base.icon.gicon !== first)
            throw new Error('Same-size update discarded the cached result');

        // The layout manager tries several sizes without waiting for a frame.
        for (const size of [64, 48, 32, 24, 16, 96, 64]) {
            base.setIconSize(size);
            const bounds = base._iconBin.child.get_preferred_size();
            if (base.icon.gicon !== first || bounds.some(n => n !== size * scale))
                throw new Error(`Expected immediate reuse at ${size * scale}, got ${bounds}`);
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
        await until(() => first.equal(base.icon.gicon), 'Re-enabling failed to restore shape');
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
        this._file = app.create_icon_texture(48);
        this._foreign = app.create_icon_texture(48);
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
    }

    disable() {
        this._item?.destroy();
        this._file?.destroy();
        this._foreign?.destroy();
        this._item = null;
    }
}
