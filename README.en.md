# Round Icons

[简体中文](README.md) / **English**　 [Download](https://github.com/adogecheems/gnome-round-icons/releases/latest)　 [Report an issue](https://github.com/adogecheems/gnome-round-icons/issues)

Give the GNOME app grid and dock a consistent circular outline. Round Icons keeps the original colors of existing circles by default. For other icons, it examines transparency and edge colors to choose a crop, extend the background, or fit the whole design inside a circle.

Targets **GNOME Shell 45 through 51**. Tested on 51.2. For versions 45 through 50, the relevant source interfaces have been checked, but runtime testing is still pending. Works with Dash to Dock. Preferences and the desktop tool follow the system language, with Simplified Chinese and English available.

## Before and after

| State | Same apps in automatic mode with accent tinting off |
| --- | --- |
| Original | ![WeChat, QQ, Tencent Meeting, NetEase Cloud Music, VS Code, ChatGPT and Chrome before processing](docs/images/before.png) |
| Enabled | ![Four icons fill the circle, QQ and VS Code fit inside a disc, and Chrome stays unchanged](docs/images/after.png) |

From left to right, the apps are WeChat, QQ, Tencent Meeting, NetEase Cloud Music, VS Code, ChatGPT and Chrome. The QQ penguin and VS Code logo fit entirely inside their circles. Chrome keeps its original round icon.

## Follow system accent color

Choose a color in **Settings → Appearance**. The app grid and dock update automatically. Two independent switches in the extension preferences let you choose which icons follow the accent.

**Tint existing round icons** is off by default. The extension samples just inside the rim to identify a background. When the background is consistent, it tints that area while preserving distinct marks and shading. On multicolor designs such as Chrome, it blends opposing hues more gently to keep the colors distinct. The original size, outline and transparency stay intact.

![Chrome, Steam, Discord, GitHub, Spotify, Telegram and WhatsApp in their original colors and with pink, blue and green accents](docs/images/circles.png)

The rows show the originals followed by pink, blue and green. If a detail becomes hard to see, choose **Keep original** for that app to bypass both switches.

**Use the system accent for new backgrounds** is on by default. The extension compares candidate colors against the brightness of individual edges and takes the system light or dark preference into account. Icons that extend their own solid or gradient backgrounds keep their colors. Choose **Fit entire icon** for an individual app to give it a new background.

![QQ and VS Code with all nine GNOME accent colors](docs/images/accents.png)

From left to right, the colors are blue, teal, green, yellow, orange, red, pink, purple and slate. Without a system accent, existing circles stay unchanged and new backgrounds use colors from the icons. Run the standalone desktop tool again with `--apply` after a color change.

### Adjust tint strength

Turn on the corresponding switch, then drag **Background tint strength** or **Round icon tint strength**. Each slider adjusts in 1% steps and remembers its value when the switch is off. A live example appears beside each slider when suitable icons are available in the theme.

![Discord, Chrome and VS Code at five strengths with a pink accent](docs/images/strength.png)

The columns show **0%, 25%, 50%, 75% and 100%**. The top two rows show existing round icons. The last row shows a new background. At 0%, the icon or background keeps its original colors. The default of 100% reproduces the adaptive tint from v8, including its protection for foreground details and multicolor designs. Try 50% to retain more of the original brand colors.

## Theme gallery

Each row shows the same seven apps. Changing the icon theme or display scale triggers a new sample and render. The extension leaves theme files untouched.

| Icon theme | Calculator, Settings, Clocks, Files, Calendar, Text Editor, System Monitor |
| --- | --- |
| Tela-circle | ![Original round Tela-circle artwork](docs/images/Tela-circle.png) |
| Adwaita | ![Round Icons with Adwaita](docs/images/Adwaita.png) |
| Papirus | ![Round Icons with Papirus](docs/images/Papirus.png) |

These previews come from the extension's renderer. Artwork varies with installed apps, theme versions and fallback icons.

## Install

Download `round-icons@gnome.mmoe.work.shell-extension.zip` from [GitHub Releases](https://github.com/adogecheems/gnome-round-icons/releases/latest). Run this command from the download directory.

```sh
gnome-extensions install --force round-icons@gnome.mmoe.work.shell-extension.zip
```

Sign out and back in, then enable the extension and open preferences.

```sh
gnome-extensions enable round-icons@gnome.mmoe.work
gnome-extensions prefs round-icons@gnome.mmoe.work
```

## Fine-tune icons

Search for an app in preferences to override the default. If a crop cuts off lettering, try **Fit entire icon**. Choose **Use default** to remove the override.

| Mode | When to use it |
| --- | --- |
| Automatic | Let the outline, color and corner details guide the choice |
| Fit entire icon | Keep text, badges and irregular shapes inside the circle |
| Center crop | Fill the circle with a photo, accepting some loss at the edges |
| Keep original | Skip one app |

**Match icon theme** estimates the diameter from common app icons. With too few samples, it uses 85% of the canvas width. Turn it off to set a diameter from 70% to 100%. Automatic detection can misclassify complex artwork.

Run `gnome-extensions disable round-icons@gnome.mmoe.work` to restore Shell icons. Before uninstalling, restore any desktop shortcuts changed by the tool below, then run `gnome-extensions uninstall round-icons@gnome.mmoe.work`.

## Optional desktop shortcut tool

Only the GitHub package includes this standalone tool for `.desktop` files in the desktop directory. It requires GTK 4, GJS, GVfs and a filesystem and desktop icon manager that support `metadata::custom-icon`.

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

Install the GNOME Shell command-line tools, GLib tools and GNU gettext. Run `./build.sh` from the repository root or `./build.sh ego` for the GNOME Extensions package without the desktop tool. Both commands write the same output filename.

Code is licensed under [GPL-2.0-or-later](COPYING). The app icons and trademarks in the previews belong to their respective owners.
