# Round Icons

[简体中文](README.md) / **English**　[Download](https://github.com/adogecheems/gnome-round-icons/releases/latest)　[Report an issue](https://github.com/adogecheems/gnome-round-icons/issues)

Round Icons turns square and irregular app icons into circles in the GNOME app grid and dock. It matches the size of round icons in your current theme and leaves existing circles alone by default. Install this extension on its own and keep your icon theme.

![WeChat, QQ, Tencent Meeting, NetEase Cloud Music, VS Code, ChatGPT and Chrome before and after automatic rounding](docs/images/preview-en.png)

WeChat's green background extends to the rim. The QQ penguin and VS Code logo fit entirely inside their circles. Chrome is already round, so it stays unchanged.

## Install

[Upgrading from an earlier version](docs/upgrade.md#english)

The extension declares support for GNOME Shell 45–51 and has been tested on 51.2. Preferences are available in English and Simplified Chinese.

Download `round-icons@gnome.mmoe.work.shell-extension.zip` from [Releases](https://github.com/adogecheems/gnome-round-icons/releases/latest) and run this command in the download directory.

```sh
gnome-extensions install --force round-icons@gnome.mmoe.work.shell-extension.zip
```

Sign out and back in. Enable Round Icons in the Extensions app and click the gear to open preferences, or run these commands.

```sh
gnome-extensions enable round-icons@gnome.mmoe.work
gnome-extensions prefs round-icons@gnome.mmoe.work
```

## Where it works

Round Icons can round app icons in the grid, folder previews, dock, application search, window previews and switchers, including icons being dragged. GNOME controls the layout and animations. Symbolic icons and encoded images supplied by other software stay untouched. Third-party interfaces that draw their own icons may behave differently.

## Adjust shape and size

Preferences show a live preview using common applications from your current theme. It updates when you adjust the diameter, change the mode or set a rule for a previewed app.

Choose a default under **Non-round icons**. If just one icon loses text or a badge, find it under **Per-app settings** and choose **Fit entire icon**. Choose **Use default** to remove that override.

| Option | Effect |
| --- | --- |
| Automatic | Uses the outline and edge colors to decide whether to crop, extend the background or add a disc |
| Fit entire icon | Scales the artwork to keep text, badges and irregular edges inside the circle |
| Center crop | Fills the circle with a photo, which can cut off the corners |
| Keep original | Skips the selected app. Available only in per-app settings |

**Match icon theme** estimates the diameter from common app icons. With too few samples, it uses 85% of the canvas width. Turn it off to set a diameter from 70% to 100%.

## Three icon themes

Round Icons rendered each row in automatic mode. From left to right the apps are Calculator, Settings, Clocks, Files, Calendar, Text Editor and System Monitor.

![Existing circles in Tela-circle and rounded icons in Papirus and Adwaita](docs/images/themes.png)

Changing the icon theme or display scale triggers a new sample. The artwork depends on your theme version and available fallback icons. Disable Round Icons to undo rounding in GNOME Shell. Theme files stay untouched.

If you used the desktop tool below, restore your shortcuts before running `gnome-extensions uninstall round-icons@gnome.mmoe.work`.

## Optional desktop shortcut tool

Only the Round Icons GitHub package includes this standalone tool for `.desktop` files in the desktop directory. It requires GTK 4, GJS, GVfs and a filesystem and desktop icon manager that support `metadata::custom-icon`.

```sh
tool="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/round-icons@gnome.mmoe.work/desktop.js"
gjs -m "$tool" --preview
```

Preview makes no changes. Replace `--preview` with `--apply` to set custom icon metadata. The tool skips existing third-party custom icons and saves PNGs under `round-icons@gnome.mmoe.work/desktop/` in the user data directory. Run it again after changing themes. Disabling the extension leaves file metadata in place. Run `gjs -m "$tool" --restore` to undo the changes.

## Rendering and reliability

The extension measures the outline on a thumbnail capped at 80 pixels on its longest side and composites from the original resolution. For smooth backgrounds, it estimates the gradient from the edges and continues it across the circle. Busy artwork may still benefit from **Fit entire icon**.

Matching requests share a task, with up to two loads in progress. PNG encoding runs in the background. Theme or scale changes cancel obsolete work. A task that exceeds four seconds falls back to the original icon. The extension detects changes to app artwork and restores the latest source when disabled.

- **App grid** prepares icons for up to 48 apps during idle time. Folders do not count toward this limit. Icons that GNOME already created are left in place. The extension remembers which icons to leave alone and reuses that decision across locations while the source and settings match.
- **Window previews** use a matching texture immediately when you open the overview. When no matching result is available, GNOME may show the original icon until the transition ends. Closing the preview cancels deferred work.
- **Display** uses the native GNOME icon. On supported Shell versions, a separate cache keeps up to 256 textures with a 16 MiB pixel budget. Standard grid icons can resize in place when they keep the original artwork or have a matching texture. If the widget still reports the old size, GNOME recreates it at the requested size. Changing the icon theme or disabling the extension clears this cache.
- **Memory** holds up to 256 results and 12 MiB of encoded PNG data. A separate cache of up to 128 decoded sources and 16 MiB of pixels allows reuse across modes and diameters.
- **Disk** holds rendered icons, markers for unchanged icons and diameter samples for theme artwork and system icon directories. After sign-in, the extension checks artwork content, size, mode, diameter and algorithm version. It watches both theme symlinks and their targets. Ordinary local files stay in memory.
- **To clear the cache**, disable the extension and remove `~/.cache/round-icons@gnome.mmoe.work/`. This directory respects `XDG_CACHE_HOME`. It holds up to 512 entries and 24 MiB of file contents. The desktop tool stores its output separately. Use that tool to restore shortcuts.

## Tests

Run the following from the repository root. The first six suites require GJS and GdkPixbuf. The last test runs the package in a private headless GNOME Shell with Bash, D-Bus and unzip. It checks grid sizing, drag animations, source updates, rule changes and cleanup on disable.

```sh
gjs -m tests/regression.js
gjs -m tests/render-edge.js
gjs -m tests/queue.js
gjs -m tests/bindings.js
gjs -m tests/cache.js
gjs -m tests/sources.js
tests/shell/run.sh
```

## Build from source

Install the GNOME Shell command-line tools, GLib tools and GNU gettext. Run `./build.sh` from the repository root or `./build.sh ego` for the GNOME Extensions package without the desktop tool. Use only `round-icons@gnome.mmoe.work.shell-extension.zip` from the repository root. The build replaces earlier archives with the same names.

See the [maintenance notes](docs/maintenance.md#maintenance-notes) for icon processing, cache invalidation, cleanup and maintainer responsibilities before submission.

Code is licensed under [GPL-2.0-or-later](COPYING). The app icons and trademarks in the previews belong to their respective owners.
