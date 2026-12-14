# Plan

Desktop first. Web and mobile are planned so that nothing built for desktop has to be redone, but
they are not started until desktop ships.

Each phase ends with something usable and a clear exit check.

## Phase 0 — Specs and groundwork (done, awaiting review)

- Specs with requirement IDs ([specs/](specs/00-overview.md)), decisions ([adr/](adr/)).
- Monorepo with `packages/core`: shared types and port interfaces, TypeScript and Vitest set up.

**Exit:** specs reviewed; open questions below answered or parked.

## Phase 1 — Core logic

Pure TypeScript, no I/O, tested with fakes.

- Timeline model and editing operations (TL-01…TL-06).
- Scanner: coarse pass + bisection, post-processing, cancellation, progress (DET-01…DET-10).
- Linking rules (LNK-01…LNK-08) and output planning (OUT-01, OUT-02, OUT-04).
- Library model, JSON format, v1 import parser (LIB-11…LIB-17).
- Preprocessing and stage 1 features (CLS-01…CLS-06), with placeholder weights.

**Exit:** full unit test coverage of the above; scanning a scripted fake video gives the expected
timeline.

## Phase 2 — Dataset and detector (can run in parallel with phase 3)

- Node frame source (needed for extraction) and `fpvnoise dataset extract`.
- Minimal review page to correct pre-labelled timelines.
- Collect and label 30–60 videos (DS-01…DS-06).
- `tools/training`: stage 1 fit + stage 2 fine-tune + ONNX export + model card (DS-07…DS-10).
- Golden fixtures (CLS-12).

**Exit:** a versioned detector bundle that beats v1 on the held-out device, measured as lost flight
time.

## Phase 3 — CLI

- Desktop adapters: FFmpeg frame source and cutter, onnxruntime-node runner (PA-01…PA-03).
- Bundled LGPL FFmpeg for Windows, macOS (arm64 + x64) and Linux.
- `fpvnoise` commands (CLI-01…CLI-06).

**Exit:** `fpvnoise run` processes a real DVR folder on all three operating systems, with outputs
checked by probe (OUT-09). CI runs the adapter suite on all three.

## Phase 4 — Desktop app

- Electron + React + Vite, reusing the phase 3 adapters in the main process
  ([ADR 0003](adr/0003-electron-for-desktop.md)).
- Library, player, timeline editor, batch progress, settings (APP-01…APP-08).
- Installers and auto-update; code signing for Windows and macOS.

**Exit:** feature parity with the v1 inventory in [07-desktop-app](specs/07-desktop-app.md);
release published.

## Phase 5 — Web (in progress)

- Web adapters: a frame source decoding our libav.js build's packets with WebCodecs (MJPEG with
  `ImageDecoder`), a cutter running the desktop cutter's `ffmpeg` arguments
  through our LGPL libav.js build ([tools/libav-build](../tools/libav-build/README.md), ADR 0004),
  onnxruntime-web. Chromium only (File System Access); the page points to the desktop app for
  speed and the full feature set.
- UI: the desktop's screens, served by `apps/web` ([ADR 0007](adr/0007-web-app-reuses-the-desktop-ui.md)).
- Built: library from picked or dropped folders and videos, scan (stage 1 and 2), player for what
  the browser plays, saving by stream copy into the picked folder. Not yet: previews for AVI/MJPEG
  (APP-02), re-encoding (OUT-15), golden fixtures run in the browser (CLS-12).

**Exit:** scan + review + output of MP4 files fully in the browser, nothing uploaded.

## Phase 6 — iOS and Android (planned)

- Expo app with two native modules (Swift, Kotlin): frame source and cutter
  ([10-platform-adapters](specs/10-platform-adapters.md)).
- ONNX Runtime runner in the same native module (`onnxruntime-android`, then `onnxruntime-objc`).

**Exit:** the same flow on a phone with MP4 files from an SD card reader.

## Decided before phase 5: how many UIs?

| Option | UIs to maintain | Trade-off |
|---|---|---|
| A. Electron UI (React DOM) + Expo app (iOS, Android, web) | 2 | Desktop UI tuned for mouse and keyboard; web comes from Expo. |
| B. Expo everywhere, Electron loads the Expo web build | 1 | One UI for all, but desktop feel (shortcuts, dense layout, drag and drop of folders) needs extra work in React Native Web. |
| C. Electron UI also served as the web app, separate Expo app for mobile | 2 | Web app equals desktop app; mobile UI separate. **Chosen** ([ADR 0007](adr/0007-web-app-reuses-the-desktop-ui.md)). |

Whatever is chosen, the core and the view state (stores/hooks driving library, scan, timeline) are
shared; only the components differ.

## Open questions

1. Sidecar `.fpvnoise.json` next to videos: on by default? (LIB-16)
2. Default `stepMs`: 5 s (proposed) or v1's 10 s? Settle with phase 2 data. (DET-05)
3. ~~Electron or Tauri for desktop?~~ Decided: Electron ([ADR 0003](adr/0003-electron-for-desktop.md)); app structure in [ADR 0006](adr/0006-engine-and-library-store.md).
4. Which devices are available for the dataset, and can a few users contribute videos from others?
5. ~~Repo name, and whether this replaces the v1 GitHub repo.~~ Decided: a new private repo,
   `mkorzunowicz/fpvnoise-next`; v1 stays where it is.
