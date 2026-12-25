// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Window previews are created synchronously before the showing signal.
// Leave a cold icon to Shell until the animation has completed. Use one
// idle source for the whole overview, not one timer per preview.
export class PreviewQueue {
    constructor() {
        this._pending = new Map();
        this._idle = 0;
    }

    has(actor) {
        return this._pending.has(actor);
    }

    cancel(actor) {
        if (this._pending.delete(actor) && !this._pending.size)
            this.clear();
    }

    schedule(actor, start) {
        if (!this._pending.size) {
            Main.overview.connectObject(
                'shown', () => this._drain(),
                'hidden', () => this.clear(), this);
        }
        this._pending.set(actor, start);
        if (Main.overview.visible && !Main.overview.animationInProgress)
            this._drain();
    }

    _drain() {
        if (this._idle)
            return;
        this._idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (!Main.overview.visible || Main.overview.animationInProgress) {
                this._idle = 0;
                return GLib.SOURCE_REMOVE;
            }
            const [actor, start] = this._pending.entries().next().value;
            this._pending.delete(actor);

            // Finish this batch before calling out. A synchronous start
            // can clear the queue or schedule another batch.
            const more = this._pending.size > 0;
            if (!more) {
                this._idle = 0;
                this.clear();
            }
            start();
            return more ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
        });
    }

    clear() {
        if (this._idle)
            GLib.Source.remove(this._idle);
        this._idle = 0;
        Main.overview.disconnectObject(this);
        this._pending.clear();
    }
}
