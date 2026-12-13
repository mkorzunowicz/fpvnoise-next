# ADR 0004 — MIT license, LGPL FFmpeg as a separate program

**Status:** accepted (licensing notes are engineering guidance, not legal advice)

## Context

v1 is GPL-3.0. That was the right call for v1: it loaded GPL builds of the FFmpeg libraries
(`avcodec`, `avformat`, … from a "gpl-shared" build) into its own process, and an app linking GPL
libraries must itself be GPL. The new project is a clean rewrite with no v1 or FFME code, so its
license can be chosen freely. The goal is broad reuse, including by other apps.

## Decision

- The project is **MIT**.
- FFmpeg is used only as a **separate program** (`ffmpeg`/`ffprobe` child processes), never linked
  into the app. On the web, the separately loaded wasm below takes its place.
- The bundled FFmpeg is an **LGPL build** (no `--enable-gpl`, so no x264/x265). Stream copy needs
  no encoders at all, so nothing is lost. The preview copies (APP-02) need a video encoder; they use
  VP9 (`libvpx`, BSD) in WebM, limited-range 4:2:0, which Chromium plays. `mpeg4`, suggested here
  first, makes files Chromium cannot play.
- Re-encoded output (OUT-15, opt-in) uses only encoders an LGPL build carries: the platform's
  hardware encoders (NVENC, Quick Sync, AMF, Media Foundation), OpenH264 (BSD) and SVT-AV1 (BSD).
  Kvazaar (BSD, HEVC) is in the build but crashed on every input in testing, so it is not used.
- Releases include FFmpeg's license text and a link to the exact source of the bundled build.
- On the web, FFmpeg is **libav.js built from [`tools/libav-build/`](../../tools/libav-build/)**:
  LGPL, no encoders, only the formats we read and write (AVI, MP4/MOV, Matroska, MPEG-TS, the
  concat demuxer), with the `ffmpeg` CLI so the web cutter runs the desktop cutter's arguments. It is
  loaded as its own `.wasm` file, never compiled into our bundle, so a user can replace it (LGPL
  §6); nothing may lock it against replacement. Decoding and encoding are the browser's
  (WebCodecs, and `ImageDecoder` for MJPEG, which WebCodecs cannot decode). ffmpeg.wasm is not used: its published core is built with `--enable-gpl` (x264,
  x265) and holds files in memory (2 GB limit). Amended 2026-12, see below.
- Third-party code and weights must be MIT, BSD, Apache-2.0 or similar. Pretrained model weights
  are checked individually (DS-08).

## Consequences

- Anyone can reuse the core, including in closed-source apps.
- Dependencies need a license check before they are added (to add to CI in phase 3).
- The v1 repo can stay GPL; it is a separate work.

## Amendment 2026-12: FFmpeg in the browser

A wasm library in a web page is not "a separate program", so the rule above was extended for the
web rather than broken: the LGPL asks that the user can swap in a modified FFmpeg, and a separately
loaded `.wasm` of an open-source app allows that without any feature for it. A spike ran the
desktop cutter's `-c copy` arguments through this build on an MJPEG+PCM AVI, an H.264+AAC MP4 and
a flight split over two AVIs: packets, durations and sizes were identical to native FFmpeg 9.1,
and, in a one-off run that `verify.mjs` does not repeat, a cut at the end of a 2.5 GB AVI read
from a disk-backed Blob took 0.3 s with 90 MiB of memory.

Each web release offers the source of the build: `tools/libav-build/` writes it to `source/`
(the FFmpeg tarball, libav.js's patches to it, our component config, the libav.js source). The
web app must also get a licences page naming FFmpeg and the LGPL.

Alternatives looked at: Mediabunny (MPL-2.0; no AVI, a trimmed copy re-encodes, no joining);
prebuilt libav.js variants (none writes AVI); our own AVI reader and writer plus mp4box.js
(permissive, but a container library of our own to maintain).
