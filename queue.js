// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

// Overlap native I/O but start at most one job per idle dispatch. A job is
// shared by all actors with the same input and rendering options. Only
// completed results enter the bounded cache, never their actor references.
export class IconQueue {
    constructor(load, apply, {limit = 256, timeout = 4000, byteLimit = 12 * 1024 * 1024,
        concurrency = 1} = {}) {
        this._load = load;
        this._apply = apply;
        this._limit = limit;
        this._byteLimit = byteLimit;
        this._bytes = 0;
        this._timeout = timeout;
        this._concurrency = Math.max(1, Math.trunc(concurrency) || 1);
        this._results = new Map();
        this._jobs = new Map();
        this._delivering = new Set();
        this._orphans = new Set();
        this._idle = 0;
        this._active = 0;
    }

    add(key, request, target, identity = key) {
        if (!this._load)
            return;
        const result = this._results.get(key);
        if (result) {
            this._results.delete(key);
            this._results.set(key, result);
            this._deliver(target, result.value);
            return;
        }
        let job = this._jobs.get(key);
        if (!job) {
            job = {key, request, identity, targets: new Set()};
            this._jobs.set(key, job);
        } else
            this._orphans.delete(job);
        job.targets.add(target);
        this._schedule();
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
        // Shell can destroy and recreate an actor in the same frame.
        // Give its replacement one idle turn to claim native work.
        if (job.cancel)
            this._orphans.add(job);
        else
            this._detach(job);
        this._schedule();
    }

    _detach(job) {
        this._jobs.delete(job.key);
        this._orphans.delete(job);
        if (job.timer)
            GLib.Source.remove(job.timer);
        if (job.cancel)
            this._active--;
    }

    _deliver(target, result) {
        try {
            this._apply(target, result);
        } catch (error) {
            console.debug(`Round Icons: ${error.message}`);
        }
    }

    _schedule() {
        if (!this._load || this._idle)
            return;
        if (!this._orphans.size && (this._active >= this._concurrency || this._jobs.size === this._active))
            return;
        this._idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idle = 0;
            if (this._orphans.size)
                this._cancelJobs(this._orphans);
            if (this._active >= this._concurrency)
                return GLib.SOURCE_REMOVE;
            for (const job of this._jobs.values()) {
                if (!job.cancel) {
                    this._start(job);
                    this._schedule();
                    break;
                }
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _store(job, value) {
        const bytes = value instanceof Gio.BytesIcon ? value.get_bytes().get_size() : 0;
        // One oversized result should not evict the entire working set.
        if (this._limit < 1 || bytes > this._byteLimit)
            return;
        while (this._results.size >= this._limit || this._bytes + bytes > this._byteLimit)
            this._evict(this._results.keys().next().value);
        this._results.set(job.key, {value, bytes, identity: job.identity});
        this._bytes += bytes;
    }

    _evict(key) {
        this._bytes -= this._results.get(key).bytes;
        this._results.delete(key);
    }

    _start(job) {
        this._active++;
        job.cancel = new Gio.Cancellable();
        const finish = (result, cache = true) => {
            if (this._jobs.get(job.key) !== job)
                return;
            this._detach(job);
            if (cache)
                this._store(job, result);
            this._delivering.add(job);
            for (const target of job.targets)
                this._deliver(target, result);
            this._delivering.delete(job);
            job.targets.clear();
            this._schedule();
        };
        job.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._timeout, () => {
            job.timer = 0;
            finish(null, false);
            job.cancel.cancel();
            return GLib.SOURCE_REMOVE;
        });
        const failed = error => {
            if (this._jobs.get(job.key) === job) {
                console.debug(`Round Icons: ${error.message}`);
                finish(null, false);
            }
        };
        try {
            this._load(job.request, job.cancel, finish)?.catch?.(failed);
        } catch (error) {
            failed(error);
        }
    }

    invalidate(identities) {
        for (const [key, result] of this._results) {
            if (identities.has(result.identity))
                this._evict(key);
        }
        this._cancel(job => identities.has(job.identity));
    }

    _cancel(matches) {
        for (const batch of this._delivering) {
            if (matches(batch))
                batch.targets.clear();
        }
        this._cancelJobs([...this._jobs.values()].filter(matches));
        this._schedule();
    }

    _cancelJobs(jobs) {
        // Detach the entire generation before cancellation. A native
        // callback may re-enter and submit a replacement with the same key.
        const tokens = [];
        for (const job of jobs) {
            this._detach(job);
            job.targets.clear();
            if (job.cancel)
                tokens.push(job.cancel);
        }
        for (const token of tokens)
            token.cancel();
    }

    cancelPending() {
        if (this._idle)
            GLib.Source.remove(this._idle);
        this._idle = 0;
        this._cancel(() => true);
    }

    dispose() {
        this._load = this._apply = null;
        this.cancelPending();
        this._results.clear();
        this._bytes = 0;
    }
}
