/**
 * Main process: the window, the video protocol, the folder picker, the library file and the IPC
 * handlers. Heavy work goes to the scan worker (docs/agents/electron.md, ADR 0006).
 */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readdirSync } from "node:fs";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, protocol, utilityProcess, type IpcMainInvokeEvent, type UtilityProcess } from "electron";
import { CHANNELS, VIDEO_SCHEME, type WorkerReply, type WorkerRequest } from "../shared/ipc.js";
import { addable } from "./addable.js";
import { checkEncode, checkOutputFile, checkScanRequest, PathGuard } from "./guard.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const guard = new PathGuard({ caseInsensitive: process.platform !== "linux" });
const libraryFile = (): string => path.join(app.getPath("userData"), "library.json");
// Folders the user picked, in this run or an earlier one. Only main writes this file; library.json
// comes from the renderer, so a path in it grants nothing.
const grantsFile = (): string => path.join(app.getPath("userData"), "grants.json");
/** APP-02: preview copies, named after the video's path, size and time so a changed file gets a new one. */
const previewDir = (): string => path.join(app.getPath("userData"), "previews");
/** Part of each preview's name: a new recipe (codec, range, size) makes new copies. */
const PREVIEW_RECIPE = "vp9-420-tv-1";

async function writeAtomically(file: string, text: string): Promise<void> {
  const temp = `${file}.tmp`;
  await writeFile(temp, text);
  await rename(temp, file);
}

async function loadGrants(): Promise<string[]> {
  if (!existsSync(grantsFile())) return [];
  const data = JSON.parse(await readFile(grantsFile(), "utf8")) as unknown;
  return Array.isArray(data) ? data.filter((d): d is string => typeof d === "string" && path.isAbsolute(d)) : [];
}

async function grant(dirs: string[]): Promise<void> {
  const all = [...new Set([...(await loadGrants()), ...dirs])];
  for (const dir of all) guard.allowRoot(dir);
  if (dirs.length > 0) await writeAtomically(grantsFile(), JSON.stringify(all, null, 2));
}

/** FFmpeg and the detector bundle: in resources when packaged, from the dev checkout otherwise. */
function resourceDirs(): { ffmpeg: string; detector: string } {
  if (app.isPackaged) return { ffmpeg: path.join(process.resourcesPath, "ffmpeg"), detector: path.join(process.resourcesPath, "detector") };
  const repo = path.resolve(app.getAppPath(), "../..");
  const cache = path.join(repo, ".cache", "ffmpeg-dl");
  const build = existsSync(cache) ? readdirSync(cache).find((n) => existsSync(path.join(cache, n, "bin"))) : undefined;
  return {
    ffmpeg: process.env["FPVNOISE_FFMPEG_DIR"] ?? (build ? path.join(cache, build, "bin") : ""),
    detector: process.env["FPVNOISE_DETECTOR_DIR"] ?? path.resolve(repo, "..", "models", "current"),
  };
}

// ---- scan worker -------------------------------------------------------------------------------

let worker: UtilityProcess | null = null;
const pending = new Map<string, { resolve(v: unknown): void; reject(e: Error): void; sender?: Electron.WebContents }>();

function startWorker(): UtilityProcess {
  const dirs = resourceDirs();
  const child = utilityProcess.fork(path.join(here, "worker.js"), [], {
    serviceName: "fpvnoise scan worker",
    env: { ...process.env, FPVNOISE_FFMPEG_DIR: dirs.ffmpeg, FPVNOISE_DETECTOR_DIR: dirs.detector },
  });
  child.on("message", (message: WorkerReply) => {
    const waiting = pending.get(message.id);
    if (!waiting) return;
    if ("progress" in message) {
      if (waiting.sender && !waiting.sender.isDestroyed()) waiting.sender.send(CHANNELS.progress, message.id, message.progress);
      return;
    }
    pending.delete(message.id);
    if (message.ok) waiting.resolve(message.value);
    else waiting.reject(new Error(message.cancelled ? `cancelled: ${message.error}` : message.error));
  });
  child.on("exit", (code) => {
    for (const [, w] of pending) w.reject(new Error(`the scan worker stopped (exit ${code})`));
    pending.clear();
    worker = null;
  });
  return child;
}

function ask(request: WorkerRequest, sender?: Electron.WebContents): Promise<unknown> {
  worker ??= startWorker();
  const w = worker;
  return new Promise((resolve, reject) => {
    pending.set(request.id, { resolve, reject, ...(sender ? { sender } : {}) });
    w.postMessage(request);
  });
}

// ---- IPC ---------------------------------------------------------------------------------------

let rendererOrigin = "";

/** Only our own window may call in (docs/agents/electron.md). */
function trusted(event: IpcMainInvokeEvent | Electron.IpcMainEvent): void {
  const url = event.senderFrame?.url ?? "";
  if (!rendererOrigin || !url.startsWith(rendererOrigin)) throw new Error(`refused IPC from ${url}`);
}

const workId = (value: unknown): string => {
  if (typeof value !== "string" || !/^[\w-]{1,64}$/.test(value)) throw new TypeError("a work id must be a short string");
  return value;
};

function registerIpc(): void {
  const handle = (channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (event, ...args) => {
      trusted(event);
      return fn(event, ...args);
    });
  };

  handle(CHANNELS.info, () => ask({ id: randomUUID(), op: "info" }));

  handle(CHANNELS.pickFolders, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const picked = await (win ? dialog.showOpenDialog(win, { properties: ["openDirectory", "multiSelections"] }) : dialog.showOpenDialog({ properties: ["openDirectory", "multiSelections"] }));
    if (picked.canceled) return null;
    const found = await addable(picked.filePaths);
    await grant(found.roots);
    return found.videos;
  });

  // LIB-01: paths come from preload's webUtils.getPathForFile, so only files the user really dropped
  handle(CHANNELS.addDropped, async (_e, paths) => {
    if (!Array.isArray(paths) || paths.length > 1000 || !paths.every((p) => typeof p === "string")) throw new TypeError("dropped paths must be strings");
    const found = await addable(paths as string[]);
    await grant(found.roots);
    return found.videos;
  });

  handle(CHANNELS.pickOutputFolder, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = { properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[], title: "Save flights to" };
    const picked = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    const dir = picked.canceled ? undefined : picked.filePaths[0];
    if (!dir) return null;
    await grant([dir]); // saving there is allowed from now on
    return dir.replaceAll("\\", "/");
  });

  handle(CHANNELS.stat, async (_e, p) => {
    let allowed: string;
    try {
      allowed = guard.check(p);
    } catch {
      return null; // outside every picked folder: shown as missing until its folder is opened again
    }
    try {
      const s = await stat(allowed);
      return { sizeBytes: s.size, modifiedAt: s.mtime.toISOString() };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  });

  handle(CHANNELS.loadLibrary, async () => {
    if (!existsSync(libraryFile())) return null;
    return JSON.parse(await readFile(libraryFile(), "utf8")) as unknown;
  });

  handle(CHANNELS.saveLibrary, async (_e, data) => {
    const json = JSON.stringify(data, null, 2);
    if (json.length > 50_000_000) throw new Error("library too large");
    await writeAtomically(libraryFile(), json);
  });

  handle(CHANNELS.probe, (_e, p) => ask({ id: randomUUID(), op: "probe", path: guard.check(p) }));
  handle(CHANNELS.continuity, (_e, a, b) => ask({ id: randomUUID(), op: "continuity", a: guard.check(a), b: guard.check(b) }));

  handle(CHANNELS.preview, async (event, id, p) => {
    const source = guard.check(p);
    const s = await stat(source);
    const key = createHash("sha256").update(`${PREVIEW_RECIPE}|${source}|${s.size}|${s.mtimeMs}`).digest("hex").slice(0, 32);
    return ask({ id: workId(id), op: "preview", path: source, dest: path.join(previewDir(), `${key}.webm`) }, event.sender);
  });

  handle(CHANNELS.thumbnail, (_e, p, atMs) =>
    ask({ id: randomUUID(), op: "thumbnail", path: guard.check(p), atMs: typeof atMs === "number" && atMs >= 0 ? Math.round(atMs) : 3_000 }),
  );
  handle(CHANNELS.scan, (event, id, p, request) =>
    ask({ id: workId(id), op: "scan", path: guard.check(p), request: checkScanRequest(request) }, event.sender),
  );
  handle(CHANNELS.save, (event, id, file, options) => {
    const o = (typeof options === "object" && options !== null ? options : {}) as Record<string, unknown>;
    const encode = checkEncode(o["encode"]);
    return ask({ id: workId(id), op: "save", file: checkOutputFile(file, guard), overwrite: o["overwrite"] === true, ...(encode ? { encode } : {}) }, event.sender);
  });
  handle(CHANNELS.encoders, () => ask({ id: randomUUID(), op: "encoders" }));
  ipcMain.on(CHANNELS.cancel, (event, id) => {
    trusted(event);
    worker?.postMessage({ id: randomUUID(), op: "cancel", target: workId(id) } satisfies WorkerRequest);
  });
}

// ---- video protocol ----------------------------------------------------------------------------

protocol.registerSchemesAsPrivileged([{ scheme: VIDEO_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

/** Serves library videos to the player, with range requests so seeking works (APP-01). */
async function serveVideo(request: Request): Promise<Response> {
  let file: string;
  try {
    file = guard.check(decodeURIComponent(new URL(request.url).pathname.slice(1)));
  } catch {
    return new Response("not allowed", { status: 403 });
  }
  const size = (await stat(file)).size;
  const types: Record<string, string> = { ".webm": "video/webm", ".mkv": "video/x-matroska", ".mov": "video/quicktime", ".avi": "video/x-msvideo" };
  const type = types[path.extname(file).toLowerCase()] ?? "video/mp4";
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get("range") ?? "");
  if (!range) {
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
      headers: { "content-type": type, "content-length": String(size), "accept-ranges": "bytes" },
    });
  }
  const start = range[1] ? Number(range[1]) : 0;
  const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
  if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, {
    status: 206,
    headers: { "content-type": type, "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes" },
  });
}

// ---- window ------------------------------------------------------------------------------------

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: "fpvnoise",
    backgroundColor: "#121519",
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  // links never open inside the app
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(rendererOrigin)) event.preventDefault();
  });
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devUrl) {
    rendererOrigin = new URL(devUrl).origin;
    void win.loadURL(devUrl);
  } else {
    const index = path.join(here, "../renderer/index.html");
    rendererOrigin = `file://`;
    void win.loadFile(index);
  }
}

// one app per user: two would race on library.json
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win?.isMinimized()) win.restore();
  win?.focus();
});

void app.whenReady().then(async () => {
  await grant([]);
  guard.allowRoot(previewDir()); // only for playing them back
  protocol.handle(VIDEO_SCHEME, serveVideo);
  registerIpc();
  worker = startWorker();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  // the worker kills its FFmpeg children when it exits (docs/agents/media.md)
  worker?.kill();
});
