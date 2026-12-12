# ADR 0006 — An engine per platform and one library store for every UI

**Status:** accepted (2026-12-10)

## Context

The desktop app (Electron) comes first; a web and phone app (Expo) follow. The core already holds
the detection logic behind fine-grained ports (`FrameSource`, `CnnRunner`, `Cutter`). Two questions
were open: where does each platform plug in, and where does the app's state (videos, scans in
progress, undo, saving) live so that a second UI does not re-implement it.

The desktop layout is a large player with a flights panel (the editor view), plus a batch table
of the whole library as a second view; both show the same state.

*Amended 2026-12-13:* the batch table became a library column beside the player (Option A of
`.agent/reports/desktop-library-mockup.html`), so there is one view. The store is unchanged.

## Decision

1. **Engine** (in `packages/core`): `createEngine(ports, detectorBundle)` returns four coarse
   operations: `probe`, `scan`, `save`, `thumbnail`. It composes the detector (stage 1, then stage 2
   for frames stage 1 is unsure of), the scanner and the cutter. This is the seam where platforms
   differ: the Electron renderer uses an IPC proxy to a `utilityProcess` that runs `createEngine`
   with FFmpeg and onnxruntime-node; the CLI, the Expo app and tests call `createEngine` in-process.
2. **Library store** (`packages/library-store`, platform-free, no React): `createLibraryStore({ engine,
   persist })` holds the library and the work on it: scan and save queues, progress, one cancel,
   per-video errors, undo and redo of timeline edits, re-scan offers when `detectorVersion` changes,
   output planning, and automatic persistence. UIs read immutable snapshots through
   `subscribe`/`getSnapshot` (a `useLibrary(selector)` hook over `useSyncExternalStore` works in React
   DOM and React Native) and call its commands.
3. **UIs are projections.** Desktop components (React DOM) and the later mobile components (React
   Native) only draw the store's state and call its commands. Timeline geometry (ms to pixels, handle
   hit-testing, frame snapping) is pure functions in the store package, so both timelines only draw.

## Rejected

- **The store in Electron's main process, renderer as a view.** Expo has no main process, so none of
  it would carry over.
- **The fine ports over IPC** (a `FrameSource` proxy): a scan asks for two raw 480p frames (about
  1.8 MB) hundreds of times per video.
- **Shared visual components through react-native-web.** Possible later; the shared store, hooks and
  timeline maths carry most of the logic without it.

## Consequences

- Core and store are tested with scripted fakes, no Electron or React.
- The desktop renderer never touches files: it gets an engine proxy, a folder picker and a
  persistence adapter from the preload script.
- A new platform implements the three ports (or an engine proxy) and a `persist` adapter, then
  writes its screens.
