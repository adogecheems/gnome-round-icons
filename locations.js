// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import {AppDisplay, AppIcon, FolderIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import {BaseIcon} from 'resource:///org/gnome/shell/ui/iconGrid.js';
import {GridSearchResult, GridSearchResults, ListSearchResults} from 'resource:///org/gnome/shell/ui/search.js';
import {WindowPreview} from 'resource:///org/gnome/shell/ui/windowPreview.js';
import {WorkspaceLayout} from 'resource:///org/gnome/shell/ui/workspace.js';

import {PreviewQueue} from './previews.js';

export function createLocations(icons) {
    const previews = new PreviewQueue();
    const hooks = new InjectionManager();
    const providers = new Set();

    let view;
    let idle = 0;

    // Let St initialize the grid's own icons during idle time, using
    // Shell's size and style. Never replace an icon that already exists.
    function prepareGrid() {
        if (idle)
            return;
        // Folders occupy slots but need no application artwork here.
        let i = 0, remaining = 48;
        idle = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            const items = view.getAllItems();
            while (i < items.length && remaining) {
                const item = items[i++];
                if (!(item instanceof AppIcon))
                    continue;
                remaining--;
                if (!item.icon.icon) {
                    item.icon.ensure_style();
                    return GLib.SOURCE_CONTINUE;
                }
            }
            idle = 0;
            if (items.length) {
                view.disconnectObject(hooks);
                view = null;
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    function watch(actor, id, preview = false) {
        if (id && actor instanceof St.Icon)
            icons.track(actor, id, preview ? previews : null);
    }

    function preview(owner) {
        const app = Shell.WindowTracker.get_default().get_window_app(owner.metaWindow);
        const icon = owner.get_children().find(child =>
            child instanceof St.Icon && child.has_style_class_name('icon-dropshadow'));
        watch(icon, app?.get_id(), true);
    }

    function provider(owner) {
        const info = owner.provider.appInfo;
        const icon = owner.providerInfo.get_child().get_first_child();
        if (icon instanceof St.Icon && info.get_icon()?.equal(icon.gicon))
            watch(icon, info.get_id());
    }

    // The built-in applications section shares its parent with remote providers.
    // Watch that container only, including providers reloaded after enable().
    function observeProviders(parent) {
        if (providers.has(parent))
            return;
        providers.add(parent);
        // Clutter renamed actor-added to child-added after GNOME 45.
        const signal = GObject.signal_lookup('child-added', parent.constructor.$gtype)
            ? 'child-added' : 'actor-added';
        parent.connectObject(signal, (_parent, section) => {
            if (section instanceof ListSearchResults)
                provider(section);
        }, 'destroy', () => providers.delete(parent), hooks);
    }

    function scan(grid) {
        const stack = [global.stage];
        while (stack.length) {
            const actor = stack.pop();
            if (actor instanceof BaseIcon) {
                grid(actor);
                continue;
            }
            if (!view && actor instanceof AppDisplay) {
                view = actor;
                view.connectObject('view-loaded', prepareGrid, hooks);
                prepareGrid();
            }
            if (actor instanceof WindowPreview)
                preview(actor);
            else if (actor instanceof AltTab.AppIcon)
                watch(actor.icon, actor.app.get_id());
            else if (actor instanceof AltTab.WindowIcon)
                watch(actor.get_first_child().get_last_child(), actor.app?.get_id());
            else if (actor instanceof ListSearchResults)
                provider(actor);
            else if (actor instanceof GridSearchResults)
                observeProviders(actor.get_parent());
            stack.push(...actor.get_children());
        }
    }

    function clear() {
        if (idle)
            GLib.Source.remove(idle);
        view?.disconnectObject(hooks);
        previews.clear();
        for (const parent of providers)
            parent.disconnectObject(hooks);
        providers.clear();
        hooks.clear();
    }

    function appIcon(original) {
        return function (...args) {
            const actor = original.apply(this, args);
            watch(actor, this.app?.get_id());
            return actor;
        };
    }

    function start() {
        const grid = bindGrid(hooks, watch, icons);
        hooks.overrideMethod(AppIcon.prototype, 'getDragActor', appIcon);
        hooks.overrideMethod(AltTab.WindowIcon.prototype, '_createAppIcon', appIcon);
        hooks.overrideMethod(AltTab.AppIcon.prototype, 'set_size', original => function (size) {
            const old = this.icon;
            original.call(this, size);
            // Shell unparents the previous switcher icon without destroying it.
            if (old && old !== this.icon)
                icons.release(old);
            watch(this.icon, this.app.get_id());
        });
        hooks.overrideMethod(WorkspaceLayout.prototype, 'addWindow', original => function (window, metaWindow) {
            // Reuse a ready texture before the actor is parented and mapped.
            preview(window);
            return original.call(this, window, metaWindow);
        });
        scan(grid);
    }

    return {start, clear};
}

// Shell routes manual sizing, style changes and update() through this factory.
// Same-size updates must always regenerate the icon, even on a texture hit.
function bindGrid(hooks, watch, icons) {
    const stock = new WeakMap();
    hooks.overrideMethod(BaseIcon.prototype, '_createIconTexture', original => function (size) {
        if (size !== this.iconSize && resize(this, stock.get(this), size, icons))
            return;
        original.call(this, size);
        grid(this);
    });

    function grid(base) {
        let owner = base.get_parent();
        while (owner && owner.icon !== base)
            owner = owner.get_parent();

        const actor = base.icon;
        if (owner instanceof AppIcon) {
            watch(actor, owner.app.get_id());
            if (owner.constructor === AppIcon && actor?.constructor === St.Icon)
                stock.set(base, {actor, owner, app: owner.app, factory: base.createIcon});
        } else if (owner instanceof FolderIcon && actor instanceof St.Widget) {
            const items = owner.view.getAllItems();
            for (const [i, bin] of actor.get_children().entries()) {
                if (bin instanceof St.Bin)
                    watch(bin.child, items[i]?.id);
            }
        } else if (owner instanceof GridSearchResult && owner.provider.id === 'applications') {
            const id = owner.metaInfo.id;
            if (id.endsWith('.desktop'))
                watch(actor, id);
        }
    }
    return grid;
}

function resize(base, record, size, icons) {
    if (!record)
        return false;
    const {actor, owner, app, factory} = record;
    if (base.icon !== actor || !base.contains(actor) || base.createIcon !== factory ||
        owner.icon !== base || owner.app !== app || base.iconSize !== actor.icon_size ||
        !icons.canResize(actor, size, app.get_app_info()?.get_icon()))
        return false;
    actor.icon_size = size;
    // St can retain the previous child's natural size while loading. The
    // grid measures immediately, so rebuild if St still reports the old size.
    const pixels = size * St.ThemeContext.get_for_stage(global.stage).scale_factor;
    if (actor.get_preferred_size().some(value => value !== pixels))
        return false;
    base.iconSize = size;
    return true;
}
