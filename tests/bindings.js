// SPDX-License-Identifier: GPL-2.0-or-later
// Run with gjs -m tests/bindings.js. No Shell session needed.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {IconBindings} from '../bindings.js';
import {iconKey} from '../sources.js';

let checks = 0;
function check(value, message) {
    if (!value)
        throw Error(message);
    checks++;
}

class FakeIcon {
    constructor(icon) {
        this._icon = icon;
        this._signals = new Map();
        this.writes = 0;
        // The extension may connect signals and update gicon, but cannot
        // stash arbitrary properties or symbols on a Shell actor.
        Object.seal(this);
    }

    connect(signal, fn) {
        check(!this._signals.has(signal), 'Duplicate signal handler');
        this._signals.set(signal, fn);
        return signal;
    }

    disconnect(signal) {
        check(this._signals.delete(signal), 'Unknown signal handler');
    }

    get gicon() {
        return this._icon;
    }

    set gicon(value) {
        this.writes++;
        this._icon = value;
        this._signals.get('notify::gicon')?.();
    }

    destroy() {
        this._signals.get('destroy')?.();
        check(!this._signals.size, 'Surviving handlers on destroyed icon');
    }
}

class Previews extends Map {
    schedule(actor, start) {
        this.set(actor, start);
    }

    cancel(actor) {
        this.delete(actor);
    }
}

const original = Gio.ThemedIcon.new('original');
const replacement = Gio.ThemedIcon.new('replacement');
const png = Gio.BytesIcon.new(new GLib.Bytes(Uint8Array.of(1)));
const second = Gio.BytesIcon.new(new GLib.Bytes(Uint8Array.of(2)));
const image = Gio.ThemedIcon.new('texture');

function setup() {
    const pending = new Set();
    const inputs = [];
    const queue = {
        add(key, request, target) {
            inputs.push(request.icon);
            pending.add(target);
            if (this.sync)
                finish(target);
        },
        remove(key, target) {
            check(key === target.key && pending.delete(target), 'Detached the wrong request');
        },
        invalidate(ids) {
            for (const target of pending) {
                if (ids.has(target.key))
                    pending.delete(target);
            }
        },
    };
    const textures = {
        supported: true,
        warm: false,
        lookup: (_actor, value) => textures.warm && value === png ? image : null,
        pending: new Set(),
        get(actor, value) {
            if (!this.warm)
                this.pending.add(actor);
            return this.lookup(actor, value) ?? value;
        },
        has: (_actor, value, size) => textures.warm && value === png && size === 64,
        cancel(actor) {
            this.pending.delete(actor);
        },
        clear() {
            check(!this.pending.size, 'A capture survived release of its actor');
        },
    };
    const icons = new IconBindings(queue, textures, (entry, icon) => {
        if (queue.calibrating)
            return;
        const identity = iconKey(icon);
        if (identity && !queue.keep)
            icons.submit(entry, identity, {icon, identity});
        else
            icons.submit(entry);
    });
    function finish(target, value = png, cacheable = true) {
        pending.delete(target);
        icons.deliver(target, value, cacheable);
    }
    function close() {
        icons.destroy();
        check(!pending.size && !icons.entries.size && !icons._index.size, 'Bindings leaked references');
    }
    return {icons, queue, textures, pending, inputs, finish, close};
}

const local = Gio.FileIcon.new(Gio.File.new_for_path('/tmp/round-fixture.svg'));
const remote = Gio.FileIcon.new(Gio.File.new_for_uri('https://example.org/icon.png'));
for (const icon of [null, png, remote, Gio.EmblemedIcon.new(original, null)]) {
    const {icons, close} = setup();
    const actor = new FakeIcon(icon);
    icons.track(actor, 'ignored');
    check(!icons.entries.size && !actor._signals.size, 'Unsupported icon acquired signals');
    close();
}

for (const icon of [original, local]) {
    const actor = new FakeIcon(icon);
    const {icons, queue, inputs, close} = setup();
    queue.sync = true;
    icons.track(actor, 'app');
    icons.track(actor, 'app');
    check(inputs.length === 1 && actor.writes === 1, 'Re-entered a synchronous result');
    check(icons.originalIcon(actor) === icon && actor.gicon === png, 'Lost original icon');
    icons.refresh();
    check(actor.writes === 1 && inputs.length === 1, 'Repeated a finished decision');
    queue.keep = true;
    icons.refresh(entry => entry.id === 'app');
    check(!icons.textures.pending.has(actor), 'Keep left its old texture capture active');
    check(actor.gicon === icon && icons._index.get('app').value === null, 'Keep did not restore the original');
    queue.keep = false;
    icons.refresh(entry => entry.id === 'app');
    check(actor.gicon === png, 'Shape could not be reapplied');
    actor.gicon = replacement;
    check(icons.originalIcon(actor) === replacement && actor.gicon === png, 'Source replacement ignored');
    icons.release(actor);
    check(!actor._signals.size && actor.gicon === replacement, 'Did not restore latest source');
    close();
}

for (const change of ['destroy', 'detach', 'same key', 'new key', 'bytes', 'empty']) {
    const actor = new FakeIcon(original);
    const {icons, pending, finish, close} = setup();
    icons.track(actor, 'app');
    const [old] = pending;
    if (change === 'destroy')
        actor.destroy();
    else if (change === 'detach')
        icons.release(actor);
    else if (change === 'same key')
        icons.refresh();
    else
        actor.gicon = change === 'bytes' ? second : change === 'empty' ? null : replacement;

    const latest = actor.gicon;
    const before = actor.writes;
    check(!pending.has(old), 'Stale target remained subscribed');
    finish(old);
    check(actor.writes === before && actor.gicon === latest, 'Late result replaced a newer input');
    if (change.endsWith('key')) {
        const [current] = pending;
        finish(current, second);
        finish(current, png);
        check(actor.gicon === second, 'A result was delivered twice');
    }
    close();
    check(actor.gicon === latest && !actor._signals.size, 'Shutdown changed the source or leaked handlers');
}

// Only the binding owns the actor lifetime. Pending captures must be
// cancelled even while waiting for the new source to finish rendering.
{
    const {icons, textures, pending, finish, close} = setup();
    const actor = new FakeIcon(original);
    icons.track(actor, 'changing');
    finish([...pending][0]);
    check(textures.pending.has(actor), 'Expected to capture a new texture');
    actor.gicon = replacement;
    check(!textures.pending.has(actor), 'Capture survived a source change');
    finish([...pending][0], second);
    actor.destroy();
    check(!textures.pending.has(actor), 'Capture survived destruction');
    close();
}

// A new GIcon may already be visible although notify::gicon is frozen.
for (const arrive of [true, false]) {
    const {icons, pending, finish, close} = setup();
    const actor = new FakeIcon(original);
    icons.track(actor, 'app');
    finish([...pending][0]);
    icons.artworkChanged(new Set([iconKey(original)]));
    actor._icon = replacement;
    if (arrive)
        finish([...pending][0], second);
    close();
    check(actor.gicon === replacement && actor.writes === 1, 'Overwrote a queued source change');
}

{
    const {icons, queue, textures, inputs, close} = setup();
    queue.sync = true;
    textures.warm = true;
    const previews = new Previews();
    const warm = new FakeIcon(original);
    icons.track(warm, 'app');
    warm.destroy();
    const preview = new FakeIcon(original);
    icons.track(preview, 'app', previews);
    check(inputs.length === 1 && !previews.size && preview.gicon === image, 'Preview missed a hot texture');
    icons.artworkChanged(new Set([iconKey(replacement)]));
    check(inputs.length === 1, 'An unrelated source caused a preview render');
    check(icons.canResize(preview, 64, original) && !icons.canResize(preview, 96, original) &&
        !icons.canResize(preview, 64, replacement), 'Unsafe in-place resize');
    textures.warm = false;
    preview._signals.get('notify::icon-size')();
    check(preview.gicon === png, 'Resize reused the previous texture');
    textures.warm = true;
    preview._signals.get('resource-scale-changed')();
    check(preview.gicon === image, 'Missing texture after rescaling');
    icons.artworkChanged(new Set([iconKey(original)]));
    check(inputs.length === 2, 'Previews missed source invalidation');
    icons.invalidatePreviews();
    preview.gicon = replacement;
    check(!icons._index.size, 'Indexed a dynamic replacement');
    preview.destroy();

    const cold = new FakeIcon(original);
    const mark = inputs.length;
    icons.track(cold, 'cold', previews);
    icons.refresh();
    const deferred = previews.get(cold);
    check(inputs.length === mark && deferred && !cold.writes, 'Ran before the overview was shown');
    cold.destroy();
    check(!previews.size, 'Deferred preview survived destruction');
    deferred();
    check(inputs.length === mark, 'Started a deferred request after destruction');

    const live = new FakeIcon(original);
    icons.track(live, 'cold', previews);
    live.gicon = replacement;
    const resume = previews.get(live);
    previews.cancel(live);
    resume();
    check(inputs.at(-1) === replacement && inputs.length === mark + 1, 'Deferred preview used an obsolete source');
    const hidden = new FakeIcon(original);
    icons.track(hidden, 'hidden', previews);
    previews.clear();
    icons.refresh(entry => entry.id === 'hidden');
    check(hidden.gicon === image, 'Cancelled preview blocked further updates');
    close();
    check(live.gicon === replacement && hidden.gicon === original, 'Preview teardown failed');
}

{
    const {icons, queue, textures, inputs, pending, finish, close} = setup();
    textures.warm = true;
    queue.sync = true;
    const originalActor = new FakeIcon(original);
    icons.track(originalActor, 'first');
    originalActor.destroy();
    for (let i = 1; i < 128; i++)
        icons._index.set('app-' + i, icons._index.get('first'));
    const updated = new FakeIcon(original);
    icons.track(updated, 'last');
    updated.destroy();
    check(icons._index.size === 128 && !icons._index.has('first'), 'Preview index grew unbounded');
    queue.sync = false;
    icons.artworkChanged(new Set([iconKey(original)]));
    const timeout = new FakeIcon(original);
    icons.track(timeout, 'last');
    finish([...pending][0], null, false);
    check(!icons._index.has('last') && !timeout.writes, 'Reused a failed result');
    const dynamic = new FakeIcon(replacement);
    const previews = new Previews();
    icons.track(dynamic, 'app-127', previews);
    check(previews.has(dynamic) && !dynamic.writes && inputs.length === 3, 'A different source hit the preview index');
    close();
    check(!previews.size, 'Preview survived shutdown');
}

// Already-round artwork needs neither a new job nor a cached texture.
{
    const {icons, inputs, pending, finish, close} = setup();
    const first = new FakeIcon(original);
    icons.track(first, 'circle');
    finish([...pending][0], null);
    first.destroy();
    const grid = new FakeIcon(Gio.ThemedIcon.new('original'));
    icons.track(grid, 'circle');
    icons.refresh();
    check(icons.canResize(grid, 96, original) && !icons.canResize(grid, 96, replacement),
        'Native sizing did not use a matching keep decision');
    check(inputs.length === 1 && !grid.writes && !pending.size, 'Rebuilt an unchanged circle');
    grid.destroy();
    const preview = new FakeIcon(original);
    const previews = new Previews();
    icons.track(preview, 'circle', previews);
    check(!previews.size && inputs.length === 1 && !preview.writes, 'Repeated a keep-original decision');
    icons.artworkChanged(new Set([iconKey(original)]));
    check(pending.size === 1 && inputs.length === 2, 'Missed a change to an unchanged circle');
    check(!icons.canResize(preview, 96, original), 'Resized during source invalidation');
    finish([...pending][0], png);
    check(!icons.canResize(preview, 96, original), 'Resized a PNG without a ready texture');
    check(preview.gicon === png, 'Kept an outdated original after invalidation');
    close();
}

// Rebuilding another location or first using a new size reuses the PNG.
// Edits to an unrelated rule or source must leave this decision intact.
{
    const {icons, textures, queue, inputs, close} = setup();
    queue.sync = true;
    const first = new FakeIcon(original);
    icons.track(first, 'known');
    first.destroy();
    icons.artworkChanged(new Set([iconKey(replacement)]));
    icons.refresh(entry => entry.id === 'other');
    const previews = new Previews();
    const grid = new FakeIcon(original);
    const preview = new FakeIcon(original);
    icons.track(grid, 'known');
    icons.track(preview, 'known', previews);
    check(inputs.length === 1 && !previews.size, 'Queued cached PNGs again');
    check(grid.gicon === png && preview.gicon === png, 'Delayed a cached PNG until after first paint');
    check(textures.pending.size === 2, 'Missing captures for new sizes');
    icons.refresh();
    check(inputs.length === 1 && grid.writes === 1 && preview.writes === 1, 'Repainted a stable icon');
    queue.keep = true;
    icons.refresh(entry => entry.id === 'known');
    check(!textures.pending.size && grid.gicon === original && preview.gicon === original,
        'The new keep rule missed a location');
    const kept = new FakeIcon(original);
    icons.track(kept, 'known', previews);
    check(!previews.size && !kept.writes && icons.canResize(kept, 96, original),
        'Explicit keep caused conversion or unnecessary scheduling');
    kept._icon = replacement;
    check(!icons.canResize(kept, 96, original), 'Resized an externally changed actor');
    kept.gicon = replacement;
    check(!icons.canResize(kept, 96, replacement), 'Resized a dynamic replacement');
    close();
}

// Calibration can briefly gate new requests while an old one is in flight.
{
    const {icons, queue, pending, inputs, finish, close} = setup();
    const actor = new FakeIcon(original);
    icons.track(actor, 'calibration');
    const [stale] = pending;
    queue.calibrating = true;
    actor.gicon = replacement;
    check(!pending.size && inputs.length === 1, 'Kept a target from the previous source');
    finish(stale);
    check(actor.gicon === replacement && actor.writes === 1, 'Applied a stale result during sizing');
    queue.calibrating = false;
    icons.refresh();
    check(inputs.length === 2 && inputs.at(-1) === replacement, 'Lost the replacement after sizing');
    finish([...pending][0], null, false);
    check(!icons.canResize(actor, 64, replacement), 'A failed decision authorized resizing');
    close();
}

print(checks + ' icon binding checks passed');
