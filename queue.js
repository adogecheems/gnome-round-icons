// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {ByteCache} from './cache.js';

// Overlap native I/O but start at most one job per idle dispatch. A job is
// shared by all actors with the same input and rendering options. Only
// completed results enter the bounded cache, never their actor references.
export class IconQueue {
    constructor(load, apply, {limit = 256, timeout = 4000, byteLimit = 12 * 1024 * 1024,
        concurrency = 1} = {}) {
        this._load = load;
        this._apply = apply;
        this._timeout = timeout;
        this._concurrency = concurrency;
        this._results = new ByteCache(limit, byteLimit);
        this._jobs = new Map();
        this._delivering = new Set();
        this._orphans = new Set();
        this._idle = 0;
        this._active = 0;
    }

    dispose() {
        this._load = this._apply = null;
        this.clear();
    }

    clear() {
        // Cancellation callbacks can immediately submit the next generation.
        this._results.clear();
        this.cancelPending();
    }

    add(key, request, target, identity = key) {
        if (!this._load)
            return;
        const result = this._results.get(key);
        if (result) {
            this._deliver(target, result.value);
            return;
        }
        let job = this._jobs.get(key);
        if (!job) {
            job = {key, request, identity, targets: new Set()};
            this._jobs.set(key, job);
            this._schedule();
        } else {
            this._orphans.delete(job);
        }
        job.targets.add(target);
    }

    remove(key, target) {
        // Applying a shared result can synchronously change a sibling's
        // source or rule, even after its batch has left the pending map.
        for (const batch of this._delivering) {
            if (batch.key === key)
                batch.targets.delete(target);
        }
        const job = this._jobs.get(key);
        if (!job || !job.targets.delete(target) || job.targets.size)
            return;
        if (!job.cancel) {
            this._jobs.delete(key);
            return;
        }
        // Shell can destroy and recreate an actor in the same frame.
        // Give its replacement one idle turn to claim native work.
        this._orphans.add(job);
        this._schedule();
    }

    _hasWork() {
        return this._orphans.size > 0 ||
            (this._active < this._concurrency && this._jobs.size > this._active);
    }

    _schedule() {
        if (this._idle || !this._hasWork())
            return;
        const source = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (this._orphans.size)
                this._cancelJobs(this._orphans);
            if (this._idle === source && this._active < this._concurrency) {
                for (const job of this._jobs.values()) {
                    if (!job.cancel) {
                        this._start(job);
                        break;
                    }
                }
            }
            // A synchronous completion may already have cancelled this
            // source and scheduled another one for a different theme.
            if (this._idle !== source)
                return GLib.SOURCE_REMOVE;
            if (this._hasWork())
                return GLib.SOURCE_CONTINUE;
            this._idle = 0;
            return GLib.SOURCE_REMOVE;
        });
        this._idle = source;
    }

    cancelPending() {
        if (this._idle)
            GLib.Source.remove(this._idle);
        this._idle = 0;
        this._cancel(() => true);
    }

    async _start(job) {
        this._active++;
        job.cancel = new Gio.Cancellable();
        const finish = (value, cacheable = true) => this._finish(job, value, cacheable);
        job.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._timeout, () => {
            job.timer = 0;
            finish(null, false);
            job.cancel.cancel();
            return GLib.SOURCE_REMOVE;
        });
        try {
            // The loader may start a native encoder and return before finish().
            await this._load(job.request, job.cancel, finish);
        } catch (error) {
            if (!(error instanceof GLib.Error))
                console.error('Round Icons: loading an icon failed', error);
            finish(null, false);
        }
    }

    _detach(job) {
        this._jobs.delete(job.key);
        this._orphans.delete(job);
        if (job.timer)
            GLib.Source.remove(job.timer);
        if (job.cancel)
            this._active--;
    }

    _finish(job, value, cacheable) {
        if (this._jobs.get(job.key) !== job)
            return;
        this._detach(job);
        if (cacheable) {
            const size = value instanceof Gio.BytesIcon ? value.get_bytes().get_size() : 0;
            this._results.set(job.key, {value, size, identity: job.identity});
        }
        this._delivering.add(job);
        for (const target of job.targets)
            this._deliver(target, value, cacheable);
        this._delivering.delete(job);
        job.targets.clear();
        this._schedule();
    }

    // A failing target must not strand the rest of a shared batch.
    _deliver(target, value, cacheable = true) {
        try {
            this._apply(target, value, cacheable);
        } catch (error) {
            console.error('Round Icons: applying an icon failed', error);
        }
    }

    invalidate(identities) {
        const matches = item => identities.has(item.identity);
        this._results.deleteIf(matches);
        this._cancel(matches);
        this._schedule();
    }

    _cancel(matches) {
        for (const batch of this._delivering) {
            if (matches(batch))
                batch.targets.clear();
        }
        this._cancelJobs(this._jobs.values(), matches);
    }

    _cancelJobs(jobs, matches = null) {
        // Detach the entire generation before cancellation. A native
        // callback may re-enter and submit a replacement with the same key.
        const tokens = [];
        for (const job of jobs) {
            if (matches && !matches(job))
                continue;
            this._detach(job);
            job.targets.clear();
            if (job.cancel)
                tokens.push(job.cancel);
        }
        for (const token of tokens)
            token.cancel();
    }
}
