# Electron (desktop app)

Hazards in `apps/desktop/`. Applies from phase 4 ([ADR 0003](../adr/0003-electron-for-desktop.md),
still proposed). When the app is created, pin the Electron version and the packaging tool here.

## Processes and the boundary
- **Main** owns windows, the filesystem and the library file. **Renderer** is the React UI and is
  untrusted: `packages/app-ui`, mounted by `src/renderer/main.tsx` with the preload bridge as its `AppApi`. **Preload** is the only bridge.
- Every window: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`,
  `webSecurity: true`. Flipping one to make something work is a security change: ask first.
- Preload exposes **named functions** with `contextBridge.exposeInMainWorld` (`api.scan(path)`,
  `api.writeOutput(plan)`), never `ipcRenderer` or a generic `send(channel, …)`.
- Every `ipcMain.handle` validates its arguments as if they came from the internet: paths must be
  videos or folders the user picked, plans must pass the core's own validation. Check
  `event.senderFrame` belongs to the app.
- IPC channel names and payload types live in one shared module both sides import.

## Heavy work stays off main
- Scanning (FFmpeg decoding, ONNX inference) and cutting run in a `utilityProcess`, with progress
  and cancellation over a message port. Main's event loop drives every window: a scan on main
  freezes the app.
- The scan worker loads the ONNX model once and reuses it ([ML guide](ml.md)).

## Video in the renderer
- The renderer cannot read arbitrary `file://` paths under the sandbox. Serve videos through a
  custom protocol registered in main (`protocol.handle`) that only serves files in the library,
  and supports range requests so seeking works.
- Chromium cannot play some DVR formats (AVI/MJPEG). Those get a cached preview copy made by
  FFmpeg (APP-02); detection and output always use the original.

## Native modules and packaging
- `onnxruntime-node` is native: rebuild it for Electron's Node ABI (`@electron/rebuild`) after
  install and after every Electron upgrade. "Compiled against a different Node.js version" means
  exactly this.
- FFmpeg binaries and native modules go in `extraResources` / `asarUnpack`; code inside the asar
  archive cannot be executed. Find them at runtime through `process.resourcesPath`, never through
  paths relative to the source tree.
- Test the packaged app, not only `electron .`: resource paths differ between them.
- Ship one FFmpeg build per OS and architecture (Windows x64, macOS arm64 and x64, Linux x64).

## State and data
- The library file and settings live under `app.getPath("userData")`, with a versioned format
  (LIB-12). Never write next to the executable.
- Code signing and notarisation (Windows, macOS) and auto-update use secrets: they are release
  steps set up once with the `wizard` skill, never improvised in a session.

## Testing
- Logic lives in `@fpvnoise/core` and is tested there, without Electron.
- End-to-end smoke tests with Playwright's `_electron.launch` against the packaged app in CI.
- IPC handlers are tested with hostile input (wrong types, `../` paths, paths outside the library).

## Upgrades
- An Electron major moves Chromium and Node: read its breaking changes, upgrade one major at a
  time, rebuild native modules, and run the packaged smoke test.
