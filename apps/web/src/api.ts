/**
 * AppApi in the browser: the shared screens (packages/app-ui) over the File System Access API, an
 * IndexedDB library and the engine's worker. The desktop's counterpart is its preload bridge.
 */
import type { AppApi, AppInfo, WorkProgress } from "@fpvnoise/app-ui";
import { isVideoPath } from "@fpvnoise/core";
import type { FileRegistry } from "./files.js";
import { idb } from "./idb.js";
import type { EngineInfo, WorkerReply, WorkerRequest } from "./engine/protocol.js";

/** DET-11: videos scanned at once. The worker shares one libav.js, so more than two only queue. */
const SCAN_CONCURRENCY = 2;

type Op = WorkerRequest extends infer R ? (R extends { op: infer O } ? O : never) : never;
type Args<O extends Op> = Omit<Extract<WorkerRequest, { op: O }>, "id" | "op">;

export function createWebApi(files: FileRegistry): AppApi {
  const worker = new Worker(new URL("./engine/worker.ts", import.meta.url), { type: "module", name: "fpvnoise engine" });
  const pending = new Map<string, { resolve(v: unknown): void; reject(e: Error): void }>();
  const listeners = new Set<(id: string, progress: WorkProgress) => void>();
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const message = event.data;
    if ("progress" in message) {
      for (const l of listeners) l(message.id, message.progress);
      return;
    }
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.ok) waiting.resolve(message.value);
    else waiting.reject(new Error(message.cancelled ? `cancelled: ${message.error}` : message.error));
  };
  worker.onerror = (e) => {
    for (const [, w] of pending) w.reject(new Error(`the engine stopped: ${e.message}`));
    pending.clear();
  };

  const ask = <O extends Op>(op: O, args: Args<O>, id: string = crypto.randomUUID()): Promise<unknown> =>
    new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, op, ...args } as WorkerRequest);
    });

  // videoUrl is synchronous: stat() keeps each video's File, and its URL is made on first use
  const known = new Map<string, { file: File; url?: string }>();

  /** Saving writes into the picked folder: ask for write access while the click still counts. */
  const writable = async (path: string): Promise<void> => {
    const root = await files.root(path);
    if ((await root.queryPermission({ mode: "readwrite" })) === "granted") return;
    if ((await root.requestPermission({ mode: "readwrite" })) !== "granted") throw new Error(`fpvnoise may not write in "${root.name}": allow it when the browser asks`);
  };

  const added = async (handles: Array<FileSystemHandle | null>): Promise<string[]> => {
    const paths: string[] = [];
    for (const h of handles) {
      if (h?.kind === "directory") paths.push(...(await files.addFolder(h as FileSystemDirectoryHandle)));
      else if (h?.kind === "file" && isVideoPath(h.name)) paths.push(await files.addFile(h as FileSystemFileHandle));
    }
    return paths;
  };

  return {
    async info(): Promise<AppInfo> {
      const engine = (await ask("info", {})) as EngineInfo;
      return { ...engine, platform: "web", scanConcurrency: SCAN_CONCURRENCY };
    },
    async pickFolders() {
      try {
        // readwrite: flights are saved into split/ beside the videos by default (OUT-03)
        return await added([await window.showDirectoryPicker({ id: "videos", mode: "readwrite" })]);
      } catch (e) {
        if ((e as Error).name === "AbortError") return null;
        throw e;
      }
    },
    addDropped(data) {
      // the items' handles can only be taken now, inside the drop event
      const handles = [...data.items].filter((i) => i.kind === "file").map((i) => i.getAsFileSystemHandle());
      return Promise.all(handles).then(added);
    },
    async pickOutputFolder() {
      try {
        return await files.addRoot(await window.showDirectoryPicker({ id: "output", mode: "readwrite" }));
      } catch (e) {
        if ((e as Error).name === "AbortError") return null;
        throw e;
      }
    },
    async stat(path) {
      try {
        const file = await files.file(path);
        const was = known.get(path);
        if (!was || was.file.lastModified !== file.lastModified || was.file.size !== file.size) {
          if (was?.url) URL.revokeObjectURL(was.url);
          known.set(path, { file });
        }
        return { sizeBytes: file.size, modifiedAt: new Date(file.lastModified).toISOString() };
      } catch {
        return null;
      }
    },
    loadLibrary: () => idb.get("library"),
    saveLibrary: (data) => idb.set("library", data),
    probe: async (path) => (await ask("probe", { path })) as Awaited<ReturnType<AppApi["probe"]>>,
    scan: async (id, path, request) => (await ask("scan", { path, request }, id)) as Awaited<ReturnType<AppApi["scan"]>>,
    async save(id, file, options) {
      await writable(file.path);
      return (await ask("save", { file, overwrite: options.overwrite, ...(options.encode ? { encode: options.encode } : {}) }, id)) as Awaited<ReturnType<AppApi["save"]>>;
    },
    encoders: async () => (await ask("encoders", {})) as Awaited<ReturnType<AppApi["encoders"]>>,
    thumbnail: async (path, atMs) => (await ask("thumbnail", { path, atMs })) as Awaited<ReturnType<AppApi["thumbnail"]>>,
    continuity: async (a, b) => (await ask("continuity", { a, b })) as number,
    preview: () => Promise.reject(new Error("the browser cannot play this video, and preview copies are not built in the web app yet: the desktop app plays it")),
    cancel: (id) => void ask("cancel", { target: id }),
    onProgress(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    videoUrl(path) {
      const entry = known.get(path);
      if (!entry) return "";
      entry.url ??= URL.createObjectURL(entry.file);
      return entry.url;
    },
  };
}
