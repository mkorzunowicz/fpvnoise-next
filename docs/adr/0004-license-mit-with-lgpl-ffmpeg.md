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
  into the app.
- The bundled FFmpeg is an **LGPL build** (no `--enable-gpl`, so no x264/x265). Stream copy needs
  no encoders at all, so nothing is lost. The preview copies (APP-02) need a video encoder; they use
  VP9 (`libvpx`, BSD) in WebM, limited-range 4:2:0, which Chromium plays. `mpeg4`, suggested here
  first, makes files Chromium cannot play.
- Re-encoded output (OUT-15, opt-in) uses only encoders an LGPL build carries: the platform's
  hardware encoders (NVENC, Quick Sync, AMF, Media Foundation), OpenH264 (BSD) and SVT-AV1 (BSD).
  Kvazaar (BSD, HEVC) is in the build but crashed on every input in testing, so it is not used.
- Releases include FFmpeg's license text and a link to the exact source of the bundled build.
- On the web, ffmpeg.wasm's default core includes GPL encoders. Use or build an LGPL core.
- Third-party code and weights must be MIT, BSD, Apache-2.0 or similar. Pretrained model weights
  are checked individually (DS-08).

## Consequences

- Anyone can reuse the core, including in closed-source apps.
- Dependencies need a license check before they are added (to add to CI in phase 3).
- The v1 repo can stay GPL; it is a separate work.
