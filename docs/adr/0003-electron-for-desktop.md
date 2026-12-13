# ADR 0003 — Electron for the desktop app

**Status:** accepted (2026-12-10, at the start of the desktop app)

## Context

The desktop app needs a UI on Windows, macOS and Linux that can run the Node adapters from phase 3
(FFmpeg child processes, `onnxruntime-node`) and play DVR video.

## Options

| | Electron | Tauri 2 |
|---|---|---|
| Runs the phase 3 Node adapters as they are | Yes (main process) | No: needs a Node sidecar, or Rust rewrites of the adapters |
| Video playback | Chromium everywhere, same codecs on all OSes (proprietary codecs included) | The OS webview: codec support differs between Windows, macOS and Linux (WebKitGTK) |
| App size | ~100–150 MB | ~10–20 MB (plus FFmpeg) |
| Auto-update, signing | Mature (electron-builder) | Built in |

## Decision

Electron. It reuses the CLI's adapters unchanged and gives the same playback behaviour on every OS.
App size matters less here than for a general utility, since FFmpeg and the model ship anyway and
users are processing gigabytes of video.

## Revisit if

The app size is a frequent complaint, or Linux webview playback in Tauri turns out to be fine for
DVR formats.
