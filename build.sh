#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
cd "$(dirname "$0")"
case "${1:-github}" in
    github) set -- --extra-source=desktop.js ;;
    ego) set -- ;;
    *) echo "Usage: ./build.sh [github|ego]" >&2; exit 2 ;;
esac
glib-compile-schemas --strict --dry-run schemas
msgfmt --check -o /dev/null po/zh_CN.po
gnome-extensions pack --force --extra-source=COPYING --extra-source=options.js \
    --extra-source=render.js --extra-source=color.js --extra-source=outline.js \
    --extra-source=bindings.js --extra-source=artwork.js \
    --extra-source=locations.js --extra-source=previews.js --extra-source=textures.js \
    --extra-source=queue.js --extra-source=cache.js --extra-source=sources.js --schema=schemas/org.gnome.shell.extensions.round-icons.gschema.xml \
    --podir=po --gettext-domain=gnome-round-icons "$@" .
