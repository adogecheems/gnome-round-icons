// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

// Serialize icon loads and yield to the compositor between tasks. A job is
// shared by all actors with the same input and rendering options. Only
// completed jobs enter the bounded cache, never their actor references.
export class IconQueue {
    constructor(load, apply, {limit = 256, timeout = 4000, byteLimit = 12 * 1024 * 1024} = {}) {
        this._load = load;
        this._apply = apply;
        this._limit = limit;
        this._byteLimit = byteLimit;
        this._bytes = 0;
        this._timeout = timeout;
        this._results = new Map();
        this._jobs = new Map();
        this._idle = 0;
        this._running = null;
    }

    add(key, request, target) {
        if (this._results.has(key)) {
            const result = this._results.get(key);
            this._results.delete(key);
            this._results.set(key, result);
            this._deliver(target, result.value);
            return;
        }
        let job = this._jobs.get(key);
        if (!job) {
            job = {key, request, targets: new Set()};
            this._jobs.set(key, job);
        }
        job.targets.add(target);
        this._schedule();
    }

    remove(key, target) {
        const job = this._jobs.get(key);
        if (!job)
            return;
        job.targets.delete(target);
        if (!job.targets.size && job !== this._running)
            this._jobs.delete(key);
    }

    _deliver(target, result) {
        try {
            this._apply(target, result);
        } catch (error) {
            console.debug(`Round Icons: ${error.message}`);
        }
    }

    _schedule() {
        if (!this._load || !this._jobs.size || this._idle || this._running)
            return;
        this._idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idle = 0;
            const job = this._jobs.values().next().value;
            if (job)
                this._start(job);
            return GLib.SOURCE_REMOVE;
        });
    }

    _start(job) {
        this._running = job;
        job.cancel = new Gio.Cancellable();
        const finish = (result, cache = true) => {
            if (this._running !== job)
                return;
            if (job.timer)
                GLib.Source.remove(job.timer);
            this._running = null;
            this._jobs.delete(job.key);
            if (cache) {
                const bytes = result instanceof Gio.BytesIcon ? result.get_bytes().get_size() : 0;
                this._results.set(job.key, {value: result, bytes});
                this._bytes += bytes;
                while (this._results.size > this._limit || this._bytes > this._byteLimit) {
                    const oldest = this._results.keys().next().value;
                    this._bytes -= this._results.get(oldest).bytes;
                    this._results.delete(oldest);
                }
            }
            for (const target of job.targets) {
                if (!this._apply)
                    break;
                this._deliver(target, result);
            }
            job.targets.clear();
            this._schedule();
        };
        job.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._timeout, () => {
            job.timer = 0;
            finish(null, false);
            job.cancel.cancel();
            return GLib.SOURCE_REMOVE;
        });
        try {
            this._load(job.request, job.cancel, finish);
        } catch (error) {
            console.debug(`Round Icons: ${error.message}`);
            finish(null, false);
        }
    }

    dispose() {
        const job = this._running;
        this._running = this._load = this._apply = null;
        if (this._idle)
            GLib.Source.remove(this._idle);
        this._idle = 0;
        if (job) {
            if (job.timer)
                GLib.Source.remove(job.timer);
            job.targets.clear();
            job.cancel.cancel();
        }
        this._jobs.clear();
        this._results.clear();
        this._bytes = 0;
    }
}
