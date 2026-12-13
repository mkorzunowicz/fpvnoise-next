#!/bin/sh
# Builds the LGPL FFmpeg wasm for the web app in Docker; nothing is installed on the host.
# usage: tools/libav-build/build.sh [out dir]   (default: .cache/libav)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-"$here/../../.cache/libav"}
mkdir -p "$out"
docker build --output "type=local,dest=$out" "$here"
echo "built into $out"
