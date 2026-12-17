# fpvnoise web

The desktop app's screens in the browser ([ADR 0007](../../docs/adr/0007-web-app-reuses-the-desktop-ui.md)):
pick or drop a folder of DVR recordings, scan, review, save the flights into the folder. Nothing is
uploaded: videos are read and written on the user's disk through the File System Access API.
Chrome and Edge only (File System Access, WebCodecs).

## What works

- Library from a picked folder, dropped folders or dropped videos (LIB-01, LIB-02); kept in
  IndexedDB with the folder handles, so it opens again after a reload (the browser may ask once
  for access again).
- Scan with both detector stages: libav.js (our LGPL build, `tools/libav-build`) reads the
  packets, WebCodecs decodes H.264 and HEVC, `ImageDecoder` decodes MJPEG, onnxruntime-web runs
  stage 2 (WebGPU, wasm fallback). Same frames and timelines as the desktop: see
  [10-platform-adapters](../../docs/specs/10-platform-adapters.md), "Built".
- Player for what the browser plays (MP4, WebM), timeline editing, thumbnails, linked flights.
- Saving by stream copy into `split/` beside the videos of a picked folder, or a folder picked in
  Settings: temporary file, duration checked, then renamed; an existing file is moved aside until
  the new one is in place (OUT-05…OUT-11). The browser asks for write access on the first save.

## Not built yet

- Playing AVI/MJPEG: the desktop makes a preview copy (APP-02); here the player says so, and
  scanning and saving still work.
- Re-encoding (OUT-15): saving with Re-encode on says to turn it off or use the desktop app.
- MPEG-4 Part 2 (some camera AVIs): no browser decoder; the scan names the codec.
- Golden fixtures (CLS-12) run in the browser.
- `split/` beside a dropped video (OUT-03): a browser gives a dropped file no access to its
  folder, so saving its flights needs a folder picked in Settings, or its folder added instead.
- Cancelling inside one file (OUT-12): a cancel stops between files and parts; the FFmpeg run
  already started finishes first.
- AAC audio in MPEG-TS for the player: the browser plays no TS; scanning and saving work.

## Run

```sh
npm run dev --workspace @fpvnoise/web     # builds the packages, copies the assets, starts Vite
npm run build --workspace @fpvnoise/web   # static site in dist/
```

`scripts/copy-assets.mjs` copies into `public/` (git-ignored) what git does not hold: the libav.js
build from `.cache/libav` and the detector bundle from `.cache/detector`, both pinned in `deps.json`
and fetched by `npm run deps -- fetch` (or `FPVNOISE_LIBAV_DIR`, `FPVNOISE_DETECTOR_DIR`).

## Layout

- `src/main.tsx`: checks the browser, gets folder access back, mounts `@fpvnoise/app-ui`.
- `src/api.ts`: `AppApi` for the browser (pickers, drops, IndexedDB, the engine worker).
- `src/files.ts`: library paths (`<folder>/<sub>/<file>`) for file handles.
- `src/engine/`: the worker and its adapters: `libav.ts` (ffprobe, ffmpeg and packets through
  libav.js), `decoder.ts`, `color.ts`, `h264.ts`, `cutter.ts`, `cnnRunner.ts`.

Tests run under Vitest in Node with the real libav.js build, against the desktop's FFmpeg adapter
on the same files. WebCodecs parts are checked in Chrome. Gotchas are in
[docs/agents/media.md](../../docs/agents/media.md).

## Licence

The libav.js build is LGPL and served as its own files, so it can be replaced. Its source is offered
on its release (`libav-6.9.8.1-1`, ADR 0008), and `public/licenses.html` names it and links there
([ADR 0004](../../docs/adr/0004-license-mit-with-lgpl-ffmpeg.md)): update the page when `deps.json`
pins another libav.js or a dependency of the bundle changes.

## Deploy

`.github/workflows/pages.yml` builds the site with `--base=/fpvnoise-next/` and publishes it to
GitHub Pages on every push to `main` (or by hand from the Actions tab):
https://mkorzunowicz.github.io/fpvnoise-next/
