#!/bin/sh
# Builds the LGPL FFmpeg wasm for the web app in Docker; nothing is installed on the host.
# usage: tools/libav-build/build.sh [out dir]   (default: .cache/libav-build; .cache/libav is the pinned
# release that npm run deps -- fetch owns, ADR 0008)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-"$here/../../.cache/libav-build"}
mkdir -p "$out"
docker build --output "type=local,dest=$out" "$here"
echo "built into $out"
