# ADR 0007 — The web app reuses the desktop's screens; mobile keeps its own

**Status:** accepted (2026-12-14)

## Context

The plan left open how many UIs to keep ([plan](../plan.md), "how many UIs?"): Expo for web and
mobile (A), Expo everywhere (B), or the desktop's React DOM screens also served as the web app (C).
The web app was asked to be on par with the desktop. The phone app (Expo, Android first) already
has its own tabbed screens, designed for touch.

## Decision

Option C. The desktop renderer's screens move into `packages/app-ui` and reach their shell only
through `AppApi` (`useApi()`); a shell implements it and calls `mountApp`. Electron's shell is its
preload bridge; the web shell (`apps/web`) implements it with the File System Access API, an
IndexedDB library and a worker that runs `createEngine` with libav.js, WebCodecs and
onnxruntime-web (ADR 0004, ADR 0006). The Expo app stays for iOS and Android.

The FFmpeg arguments and output parsers, and the frame source's rules, move into a platform-free
part of `@fpvnoise/ffmpeg` (`./recipes`), so the desktop (child processes) and the web (libav.js)
find the same frame times, keyframes and cuts.

## Consequences

- A screen change reaches desktop and web at once; the web needs no screens of its own.
- `AppApi` is the seam: what a browser cannot do (paths, previews, re-encoding for now) is said
  by the shell's implementation, not by the screens.
- Two UIs to keep (desktop/web and mobile), as option A, but the second is the one that differs
  for good reason (touch).
- The web app is Chromium-only, as before.
