// SPDX-License-Identifier: GPL-2.0-or-later
// Run with gjs -m tests/sources.js. No desktop session is required.
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {artworkKey, cacheKey} from '../cache.js';
import {ArtworkWatch, iconKey, fileKey, isInstalledIcon, SourceCache} from '../sources.js';

let checks = 0;
function check(value, message) {
    if (!value)
        throw new Error(message);
    checks++;
}

function image(size, color) {
    const pixels = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, size, size);
    pixels.fill(color);
    return pixels;
}

const a = image(16, 0x339966ff);
const b = image(16, 0x339967ff);
const c = image(16, 0x339968ff);
const png = pixels => pixels.save_to_bufferv('png', [], [])[1];
const input = Gio.BytesIcon.new(new GLib.Bytes(png(a)));
check(iconKey(null) === null && iconKey(input) === null, 'Adopted external image bytes');
check(iconKey(Gio.FileIcon.new(Gio.File.new_for_uri('smb://example.invalid/test'))) === null,
    'Network resources must be ignored');

const system = Gio.File.new_for_path(GLib.get_system_data_dirs()[0]);
const fileIcon = path => Gio.FileIcon.new(system.resolve_relative_path(path));
check(isInstalledIcon(fileIcon('icons/hicolor/test.png')), 'Installed app icon treated as private');
check(!isInstalledIcon(fileIcon('icons-other/test.png')), 'Confused a path prefix with a directory');
check(!isInstalledIcon(fileIcon('icons/../private/test.png')), 'Accepted path outside icon tree');
check(!isInstalledIcon(input), 'Memory input classified as a system file');
check(!isInstalledIcon(Gio.FileIcon.new(Gio.File.new_for_uri('smb://example.invalid/icons/test'))),
    'Remote file classified as a system file');

const config = {size: 160, diameter: .85, mode: 'fit', force: false};
const key = artworkKey('art', config);
check(/^[0-9a-f]{64}$/.test(key), 'Invalid key');
check(key === artworkKey('art', {...config}), 'Unstable key');
for (const field of [{size: 256}, {diameter: .86}, {mode: 'crop'}, {force: true}, {sample: true}])
    check(key !== artworkKey('art', {...config, ...field}), 'Rendering options shared a key');
check(key !== artworkKey('other', config), 'Different artwork shared a key');
check(key !== cacheKey(a, config), 'Pixel and encoded input keys collided');

const root = Gio.File.new_for_path(GLib.dir_make_tmp('round-sources-XXXXXX'));
const svg = root.get_child('source.svg');
const raster = root.get_child('source.png');
const digestWatch = new ArtworkWatch(() => {});
const digest = (file, cancel = new Gio.Cancellable()) =>
    fileKey(file.get_path(), cancel, digestWatch, file.get_path());

function writeSvg(fill) {
    const data = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">
        <rect width="16" height="16" fill="#${fill}"/></svg>`;
    GLib.file_set_contents(svg.get_path(), data);
    // Hold the timestamp and size fixed to catch metadata-only lookups.
    const attributes = new Gio.FileInfo();
    attributes.set_attribute_uint64('time::modified', 1700000000);
    attributes.set_attribute_uint32('time::modified-usec', 0);
    svg.set_attributes_from_info(attributes, Gio.FileQueryInfoFlags.NONE, null);
}

try {
    const path = iconKey(Gio.FileIcon.new(svg));
    // Gio can serialize these two icon types to exactly the same string.
    const theme = iconKey(Gio.ThemedIcon.new(svg.get_path()));
    check(path && theme && path !== theme, 'File and theme identities collided');
    check(path === iconKey(Gio.FileIcon.new(svg)), 'Repeated file identity changed');
    check(theme === iconKey(Gio.ThemedIcon.new(svg.get_path())), 'Repeated theme identity changed');
    check(await digest(svg) === null, 'Nonexistent file had a digest');
    writeSvg('123456');
    const initial = await digest(svg);
    check(typeof initial === 'string' && initial.length > 0, 'SVG fingerprint missing');
    check(await digest(svg) === initial, 'SVG fingerprint changed without an edit');
    writeSvg('123457');
    const edited = await digest(svg);
    check(edited && edited !== initial, 'In-place SVG replacement was missed');
    writeSvg('123456');
    check(await digest(svg) === initial, 'Restoring source content failed');
    GLib.file_set_contents(raster.get_path(), png(a));
    const changes = [];
    const watch = new ArtworkWatch(ids => changes.push(...ids));
    const delay = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
    try {
        watch.track(svg, 'one');
        watch.track(svg, 'alias');
        watch.track(raster, 'other');
        writeSvg('fedcba');
        for (let i = 0; i < 40 && !changes.length; i++)
            await delay(50);
        check(changes.includes('one') && changes.includes('alias') && !changes.includes('other'),
            'Replaced file did not invalidate just the affected identities');
        watch.clear();
        changes.length = 0;
        writeSvg('123456');
        await delay(180);
        check(changes.length === 0, 'Late callback after clearing file monitors');
    } finally {
        watch.clear();
    }
    // Theme aliases often form a chain. Updating just the real file must
    // refresh the alias, and retargeting must stop watching old artwork.
    const link = root.get_child('alias.svg');
    const intermediate = root.get_child('intermediate.svg');
    const watchLink = () => fileKey(link.get_path(), new Gio.Cancellable(), watch, 'linked');
    try {
        intermediate.make_symbolic_link(svg.get_path(), null);
        link.make_symbolic_link(intermediate.get_basename(), null);
        check(await watchLink() === initial, 'Aliased SVG content was not resolved');
        writeSvg('123457');
        for (let i = 0; i < 40 && !changes.length; i++)
            await delay(50);
        check(changes.includes('linked'), 'Changing the target left the alias stale');
        intermediate.delete(null);
        intermediate.make_symbolic_link(raster.get_basename(), null);
        check(await watchLink() === await digest(raster), 'Retargeted alias used old artwork');
        await delay(180);
        changes.length = 0;
        writeSvg('123456');
        await delay(180);
        check(changes.length === 0, 'A stale alias caused an unrelated invalidation');
        intermediate.delete(null);
        intermediate.make_symbolic_link(link.get_basename(), null);
        check(await watchLink() === null, 'Cyclic alias yielded a cache key');
    } finally {
        watch.clear();
        for (const alias of [intermediate, link]) {
            if (alias.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null) === Gio.FileType.SYMBOLIC_LINK)
                alias.delete(null);
        }
    }
    // More replacements than the directory limit should still monitor
    // the newest file, even when each replacement has a different parent.
    const roots = [];
    try {
        changes.length = 0;
        for (let i = 0; i < 33; i++) {
            const dir = root.get_child('dir-' + i);
            dir.make_directory(null);
            roots.push(dir);
            watch.track(dir.get_child('icon.svg'), 'moving');
        }
        watch.track(svg, 'moving');
        writeSvg('abcdef');
        for (let i = 0; i < 40 && !changes.length; i++)
            await delay(50);
        check(changes.includes('moving'), 'Stale directory monitors exhausted the budget');
    } finally {
        watch.clear();
        for (const dir of roots)
            dir.delete(null);
    }
    const original = await digest(raster);
    check(typeof original === 'string' && original.length > 0, 'PNG fingerprint missing');
    const cancel = new Gio.Cancellable();
    cancel.cancel();
    check(await digest(raster, cancel) === null, 'Cancelled request returned a key');
    check(await digest(raster) === original, 'Cancelled request spoiled the next read');
    GLib.file_set_contents(raster.get_path(), png(b));
    const replacement = await digest(raster);
    check(replacement && replacement !== original, 'PNG replacement was missed');
    GLib.file_set_contents(raster.get_path(), new Uint8Array(1024 * 1024 + 1));
    check(await digest(raster) === null, 'Oversized file read as a cacheable input');
} finally {
    digestWatch.clear();
    for (const file of [svg, raster]) {
        if (file.query_exists(null))
            file.delete(null);
    }
    root.delete(null);
}

const entries = new SourceCache({limit: 2});
check(entries.get('a') === undefined, 'Cold cache was not empty');
entries.put('a', a);
entries.put('b', b);
check(entries.get('a') === a, 'A warm lookup did not reuse the decoded image');
entries.put('c', c);
check(entries.get('b') === undefined, 'Least recently used image survived eviction');
check(entries.get('a') === a && entries.get('c') === c, 'Recently used image was evicted');
entries.clear();
check(entries.get('a') === undefined && entries.get('c') === undefined, 'Theme reset left old images');

const bytes = new SourceCache({limit: 10, byteLimit: 2 * a.get_byte_length()});
bytes.put('a', a);
bytes.put('a', b);
bytes.put('b', c);
check(bytes.get('a') === b && bytes.get('b') === c, 'Replacement counted twice');
bytes.put('c', a);
check(bytes.get('a') === undefined && bytes.get('c') === a, 'Byte budget exceeded');
bytes.put('large', image(32, 0xffffffff));
check(bytes.get('large') === undefined, 'Oversized decoded image retained');
bytes.clear();
bytes.put('a', a);
bytes.put('b', b);
check(bytes.get('a') === a && bytes.get('b') === b, 'Stale byte count after reset');

print(`${checks} icon identity and decoded image checks passed`);
