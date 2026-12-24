#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
cd "$(dirname "$0")"
case "${1:-github}" in
    github|ego) target=${1:-github} ;;
    *) echo "Usage: ./build.sh [github|ego]" >&2; exit 2 ;;
esac
root=$PWD
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
pack() {
    name=$1
    dir=$2
    shift 2
    dest="$stage/$name"
    mkdir -p "$dest/schemas"
    schema="schemas/org.gnome.shell.extensions.$name.gschema.xml"
    cp "$dir/$schema" "$dest/schemas/"
    cp -R "$dir/po" "$dest/"
    cp "$dir/metadata.json" "$dir/extension.js" "$dir/prefs.js" "$dir/options.js" "$dest/"
    cp COPYING runtime.js queue.js outline.js pipeline.js "$@" "$dest/"
    (
        cd "$dest"
        glib-compile-schemas --strict --dry-run schemas
        msgfmt --check -o /dev/null po/zh_CN.po
        set --
        for file in *.js; do
            case "$file" in
                extension.js|prefs.js) ;;
                *) set -- "$@" "--extra-source=$file" ;;
            esac
        done
        gnome-extensions pack --force --extra-source=COPYING --schema="$schema" \
            --podir=po --gettext-domain="gnome-$name" "$@" .
    )
}
set -- render.js color.js
if [ "$target" = github ]; then set -- "$@" desktop.js; fi
pack round-icons . "$@"
pack accent-icons accent accent/tint.js accent/palette.js accent/background.js
cp "$stage"/*/*.shell-extension.zip "$root/"
