// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {IconQueue} from '../queue.js';

let checks = 0;
function check(test, message) {
    if (!test)
        throw new Error(message);
    checks++;
}

function until(ready) {
    const deadline = GLib.get_monotonic_time() + 3000000;
    const loop = new GLib.MainLoop(null, false);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2, () => {
        if (!ready() && GLib.get_monotonic_time() < deadline)
            return GLib.SOURCE_CONTINUE;
        loop.quit();
        return GLib.SOURCE_REMOVE;
    });
    loop.run();
    check(ready(), 'Queue did not settle');
}

function fixture(options = {}) {
    const tasks = [], results = [];
    const queue = new IconQueue(
        (request, cancel, finish) => tasks.push({request, cancel, finish}),
        (target, result) => results.push([target, result]),
        {concurrency: 2, ...options});
    return {tasks, results, queue};
}

// Replacing a widget while loading should neither restart the load nor
// deliver a result to the detached one. Each shared job gets one timeout.
{
    const {tasks, results, queue} = fixture();
    queue.add('a', 'first', 1);
    queue.add('a', 'first', 2);
    queue.add('b', 'second', 3);
    queue.add('c', 'third', 4);
    queue.add('d', 'fourth', 5);
    queue.remove('d', 5);
    until(() => tasks.length === 2);
    check(tasks[1].request === 'second', 'Duplicate load or wrong order');
    queue.remove('a', 1);
    queue.remove('a', 2);
    check(!tasks[0].cancel.is_cancelled(), 'No time for a replacement');
    queue.add('a', 'same', 6);
    queue.remove('b', 3);
    until(() => tasks.length === 3);
    check(tasks[2].request === 'third', 'Did not resume the next load');
    check(tasks[1].cancel.is_cancelled() && !tasks[0].cancel.is_cancelled(), 'Wrong orphan cancelled');
    tasks[0].finish('ready');
    tasks[1].finish('obsolete');
    check(results.length === 1 && results[0][0] === 6, 'Wrong actor updated');
    queue.cancelPending();
    check(tasks[2].cancel.is_cancelled(), 'Request survived refresh');
    queue.add('a', 'cached', 7);
    queue.add('c', 'replacement', 8);
    tasks[2].finish('late');
    until(() => tasks.length === 4);
    tasks[3].finish('fresh');
    check(results.length === 3 && results[1][1] === 'ready' && results[2][1] === 'fresh',
        'Stale callback or missing memory hit');
    queue.add('x', 'new', 9);
    queue.add('y', 'new', 10);
    until(() => tasks.length === 6);
    queue.remove('x', 9);
    queue.dispose();
    check(tasks.slice(4).every(t => t.cancel.is_cancelled()), 'Active tasks survived dispose');
    tasks[4].finish('late');
    queue.add('a', 'first', 11);
    check(results.length === 3, 'Disposed queue accepted a callback');
}

// A settings change while delivering a result can synchronously submit
// the same key again. Do not reuse its old value or lose the new idle source.
{
    const results = [];
    const queue = new IconQueue((request, _cancel, done) => done(request),
        (target, value, cacheable) => {
            results.push([target, value, cacheable]);
            if (target === 1) {
                queue.clear();
                queue.add('app', 'fresh', 3);
            }
        });
    queue.add('app', 'old', 1);
    queue.add('app', 'old', 2);
    until(() => results.length >= 2);
    queue.add('app', 'unused', 4);
    check(results.map(([target]) => target).join() === '1,3,4', 'Obsolete or missing delivery after clear');
    check(results[1][1] === 'fresh' && results[2][1] === 'fresh', 'Cleared result reappeared');
    check(results.every(([, , cacheable]) => cacheable), 'Lost the cacheable flag');
    queue.dispose();
}

{
    const {queue, tasks, results} = fixture();
    queue.add('app', 'old', 1);
    until(() => tasks.length === 1);
    queue.clear();
    check(tasks[0].cancel.is_cancelled(), 'Clearing did not cancel active work');
    queue.add('app', 'replacement', 2);
    tasks[0].finish('expired');
    until(() => tasks.length === 2);
    tasks[1].finish('valid');
    check(results.length === 1 && results[0][1] === 'valid', 'Late completion crossed a clear');
    queue.dispose();
}

// Gio cancellation is synchronous. Resubmitting the same key during a
// cancellation must neither reuse the old task nor lose its replacement.
{
    const {queue, tasks, results} = fixture();
    queue.add('a', 'old', 1);
    queue.add('b', 'old', 2);
    until(() => tasks.length === 2);
    tasks[0].cancel.connect(() => queue.add('b', 'fresh', 3));
    queue.cancelPending();
    check(tasks[1].cancel.is_cancelled(), 'Second job survived cancellation');
    tasks[1].finish('stale');
    until(() => tasks.length === 3);
    tasks[2].finish(tasks[2].request);
    check(results.length === 1 && results[0].join() === '3,fresh', 'Lost job submitted during cancellation');
    queue.dispose();
}

{
    const results = [];
    const queue = new IconQueue((request, _cancel, done) => {
        if (request === 'error')
            throw new Error('simulated synchronous decode failure');
        done(request);
    }, (_target, value, cacheable) => results.push({value, cacheable}));
    queue.add('app', 'error', 1);
    until(() => results.length === 1);
    check(results[0].value === null && !results[0].cacheable, 'Failure reported as a reusable result');
    queue.add('app', 'retry', 1);
    until(() => results.length === 2);
    check(results[1].value === 'retry' && results[1].cacheable, 'Retry was not cached');
    queue.dispose();
}

// Applying the shared result to one actor can update a sibling's rule,
// invalidate its artwork or disable the entire extension synchronously.
for (const action of ['replace', 'invalidate', 'refresh', 'dispose']) {
    const results = [];
    const queue = new IconQueue((request, _cancel, finish) => finish(request),
        (target, value) => {
            results.push(target + '=' + value);
            if (target !== 'first')
                return;
            if (action === 'replace') {
                queue.remove('a', 'second');
                queue.add('b', 'new', 'second');
            } else if (action === 'invalidate') {
                queue.invalidate(new Set(['source']));
            } else if (action === 'refresh') {
                queue.cancelPending();
            } else {
                queue.dispose();
            }
        });
    queue.add('b', 'new', 'prime');
    until(() => results.length === 1);
    queue.add('a', 'old', 'first', 'source');
    queue.add('a', 'old', 'second', 'source');
    until(() => results.length >= 2);
    check(results.join(',') === 'prime=new,first=old' + (action === 'replace' ? ',second=new' : ''),
        'Obsolete delivery during ' + action);
    queue.dispose();
}

{
    const {tasks, results, queue} = fixture({timeout: 40});
    queue.add('sample', {sample: true}, null);
    queue.add('a', 'regular', 1);
    until(() => tasks.length === 2);
    tasks[1].finish('ready');
    until(() => results.length === 2);
    check(results[0][0] === 1 && results[1][0] === null && results[1][1] === null &&
        tasks[0].cancel.is_cancelled(), 'Timeout failed to notify the sample target');
    queue.add('sample', {sample: true}, null);
    until(() => tasks.length === 3);
    tasks[0].finish(.6);
    tasks[2].finish(.8);
    check(results.length === 3 && results[2][1] === .8, 'Timeout poisoned the sample cache');
    queue.dispose();
}

{
    const {tasks, results, queue} = fixture({byteLimit: 6});
    function load(key, bytes) {
        const index = tasks.length;
        queue.add(key, key, key);
        until(() => tasks.length === index + 1);
        tasks[index].finish(Gio.BytesIcon.new(new GLib.Bytes(new Uint8Array(bytes))));
    }
    load('a', 2);
    load('b', 4);
    load('large', 7);
    queue.add('a', 'a', 2);
    check(results.length === 4, 'Oversized result evicted valid icons');
    load('c', 2);
    queue.add('a', 'a', 3);
    check(results.length === 6, 'Cache hits must update recency');
    load('b', 6);
    load('a', 2);
    queue.dispose();
}

{
    const {tasks, results, queue} = fixture();
    queue.add('fit', 1, 1, 'app');
    queue.add('other', 2, 2, 'unchanged');
    until(() => tasks.length === 2);
    tasks[0].finish('outdated');
    tasks[1].finish('stable');
    queue.add('crop', 3, 3, 'app');
    until(() => tasks.length === 3);
    queue.add('auto', 4, 4, 'app');
    queue.remove('crop', 3);
    queue.invalidate(new Set(['app']));
    check(tasks[2].cancel.is_cancelled(), 'Invalidated orphan was not cancelled immediately');
    queue.add('fit', 5, 5, 'app');
    queue.add('crop', 6, 6, 'app');
    queue.add('other', 7, 7, 'unchanged');
    check(results.length === 3 && results[2][1] === 'stable', 'Unrelated cache entry lost');
    until(() => tasks.length === 5);
    check(tasks[3].request === 5 && tasks[4].request === 6, 'Queued request survived invalidation');
    tasks[2].finish('obsolete');
    tasks[3].finish('fresh');
    tasks[4].finish('fresh');
    check(results.length === 5 && results.slice(3).every(x => x[1] === 'fresh'),
        'Stale result delivered');
    queue.dispose();
}

{
    const results = [];
    const queue = new IconQueue(async () => {
        throw new Error('simulated async decode failure');
    }, (_target, value) => results.push(value));
    queue.add('a', null, 1);
    until(() => results.length === 1);
    check(results[0] === null, 'Async error did not restore the original icon');
    queue.dispose();
}

print('Icon queue: ' + checks + ' checks passed');
