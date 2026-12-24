# Round Icons & Accent Icons

[简体中文](README.md) / **English**　 [Download](https://github.com/adogecheems/gnome-round-icons/releases/latest)　 [Report an issue](https://github.com/adogecheems/gnome-round-icons/issues)

Use **Round Icons** for shape, **Accent Icons** for color, or both. Each ZIP is self-contained. When both are active, the extensions load each icon once and apply color after shaping.

![Original, Round Icons only, Accent Icons only and both enabled](docs/images/split-en.png)

| Package | What it does |
| --- | --- |
| Round Icons v11 | Fits, crops or extends icons into circles. Preserves existing round icons by default. |
| [Accent Icons v1](https://github.com/adogecheems/gnome-accent-icons/releases/tag/v1) | Uses the desktop accent while preserving the icon outline. Supports per-app color exclusions. |

The packages declare GNOME Shell 45–51 and were tested together on 51.2. Accent Icons requires the desktop to expose an accent color. On systems without one it leaves icons unchanged. Both have English and Simplified Chinese preferences.

**Upgrading from v10** keeps the Round Icons UUID, size, mode and per-app rules. Install and enable Accent Icons to continue tinting. Its two switches start on and use separate settings. The old mix percentages are ignored. Do not run the combined v10 extension alongside Accent Icons.

## Before and after

| State | Same apps in automatic mode with accent tinting off |
| --- | --- |
| Original | ![WeChat, QQ, Tencent Meeting, NetEase Cloud Music, VS Code, ChatGPT and Chrome before processing](docs/images/before.png) |
| Enabled | ![Four icons fill the circle, QQ and VS Code fit inside a disc, and Chrome stays unchanged](docs/images/after.png) |

From left to right, the apps are WeChat, QQ, Tencent Meeting, NetEase Cloud Music, VS Code, ChatGPT and Chrome. The QQ penguin and VS Code logo fit entirely inside their circles. Chrome keeps its original round icon.

## Accent Icons

Choose a color in **Settings → Appearance**. One switch controls non-round icons, including those rounded by Round Icons. The other controls icons that were already round. Both have live previews when the theme provides suitable examples. Turn on **Keep original colors** for any app to opt out of coloring without changing its shape settings. Simple white marks can become colored symbols on light surfaces. Complex logos may keep their original colors.

![Four themes before and after tinting](docs/images/layered-native.png)

[Dark mode with a blue accent](docs/images/layered-native-dark.png)

## Theme gallery

Each row shows the same seven apps. Changing the icon theme or display scale triggers a new sample and render. The extension leaves theme files untouched.

| Icon theme | Calculator, Settings, Clocks, Files, Calendar, Text Editor, System Monitor |
| --- | --- |
| Tela-circle | ![Original round Tela-circle artwork](docs/images/Tela-circle.png) |
| Adwaita | ![Round Icons with Adwaita](docs/images/Adwaita.png) |
| Papirus | ![Round Icons with Papirus](docs/images/Papirus.png) |

These previews come from the extension's renderer. Artwork varies with installed apps, theme versions and fallback icons.

## Install

In the folder with the ZIPs, run only the lines for the extensions you want. Build the packages locally with `./build.sh` if needed.

```sh
gnome-extensions install --force round-icons@gnome.mmoe.work.shell-extension.zip
gnome-extensions install --force accent-icons@gnome.mmoe.work.shell-extension.zip
```

Sign out and back in, then enable the extensions you installed. Use the gear beside each extension in the Extensions app to open its preferences.

```sh
gnome-extensions enable round-icons@gnome.mmoe.work
gnome-extensions enable accent-icons@gnome.mmoe.work
```

## Round Icons preferences

Search for an app in preferences to override the default. If a crop cuts off lettering, try **Fit entire icon**. Choose **Use default** to remove the override.

| Mode | When to use it |
| --- | --- |
| Automatic | Let the outline, color and corner details guide the choice |
| Fit entire icon | Keep text, badges and irregular shapes inside the circle |
| Center crop | Fill the circle with a photo, accepting some loss at the edges |
| Keep original | While Round Icons is active, skip both stages for one app |

**Match icon theme** estimates the diameter from common app icons. With too few samples, it uses 85% of the canvas width. Turn it off to set a diameter from 70% to 100%. Automatic detection can misclassify complex artwork.

Disable both extensions to restore the original Shell icons. Before uninstalling, restore any desktop shortcuts changed by the tool below, then run `gnome-extensions uninstall round-icons@gnome.mmoe.work`.

## Optional desktop shortcut tool

This tool handles shape only. Accent Icons operates inside GNOME Shell.

Only the Round Icons GitHub package includes this standalone tool for `.desktop` files in the desktop directory. It requires GTK 4, GJS, GVfs and a filesystem and desktop icon manager that support `metadata::custom-icon`.

```sh
tool="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/round-icons@gnome.mmoe.work/desktop.js"
gjs -m "$tool" --preview
```

Preview makes no changes. Replace `--preview` with `--apply` to set custom icon metadata. The tool skips existing third-party custom icons and saves PNGs under `round-icons@gnome.mmoe.work/desktop/` in the user data directory. Run it again after changing themes. Disabling the extension leaves file metadata in place. Run `gjs -m "$tool" --restore` to undo the changes.

## Rendering and reliability

The extension measures the outline on a thumbnail capped at 80 pixels on its longest side and composites from the original resolution. For smooth backgrounds, it estimates the gradient from the edges and continues it across the circle. Busy artwork may still benefit from **Fit entire icon**.

Concurrent requests share a single load. Scale and theme changes cancel pending work. An asynchronous load that takes over four seconds falls back to the original icon so the queue can continue. The cache holds up to 256 results and 12 MiB of encoded PNG data. This limit excludes visible icons and temporary decoding buffers.

With GJS and GdkPixbuf installed, run `gjs -m tests/regression.js` from the repository root. The tests run without a graphical session and cover all four switch combinations, nine accent colors, small outlines, badges, gradients, translucency, cropping, eviction, timeouts, late callbacks and teardown.

## Build from source

Install the GNOME Shell command-line tools, GLib tools and GNU gettext. Run `./build.sh` from the repository root or `./build.sh ego` for the GNOME Extensions package without the desktop tool. Both commands produce two ZIPs in the repository root, overwriting earlier builds. Each package includes its own copy of the loading and composition modules.

Code is licensed under [GPL-2.0-or-later](COPYING). The app icons and trademarks in the previews belong to their respective owners.
