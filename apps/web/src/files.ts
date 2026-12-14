/**
 * Library paths for the browser's file handles (File System Access API, Chromium). A path is
 * `<root>/<folders>/<file>`: the root is a folder the user picked (or a file they dropped), named
 * after it and kept in IndexedDB, so the same paths open again after a reload. Works in the page
 * and in the engine's worker: handles survive both IndexedDB and postMessage.
 */
import { isVideoPath } from "@fpvnoise/core";

/** Where the roots are kept: IndexedDB in the app, memory in tests. */
export interface KeyValue {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface FileRegistry {
  /** LIB-02: registers the folder and returns the paths of every video in it (`split/` left out). */
  addFolder(dir: FileSystemDirectoryHandle): Promise<string[]>;
  /** OUT-03: registers a folder for saved flights and returns its path, listing nothing. */
  addRoot(dir: FileSystemDirectoryHandle): Promise<string>;
  /** LIB-01: registers a single dropped video; its path is its name. */
  addFile(file: FileSystemFileHandle): Promise<string>;
  file(path: string): Promise<File>;
  fileHandle(path: string): Promise<FileSystemFileHandle>;
  /** The folder at `path` (`<root>/<folders>`), made if `create`. */
  folder(path: string, options?: { create?: boolean }): Promise<FileSystemDirectoryHandle>;
  /** The handle a path's root names: what a permission is asked for. */
  root(path: string): Promise<FileSystemHandle>;
  roots(): Promise<Map<string, FileSystemHandle>>;
}

const KEY = "roots";

export function createFileRegistry(store: KeyValue): FileRegistry {
  // the page and the engine worker each keep a copy: one adds roots the other has not read yet
  let cache: Map<string, FileSystemHandle> | null = null;
  const load = async (fresh = false): Promise<Map<string, FileSystemHandle>> => {
    if (!cache || fresh) {
      const saved = await store.get(KEY);
      cache = saved instanceof Map ? (saved as Map<string, FileSystemHandle>) : new Map();
    }
    return cache;
  };

  /** The name `handle` is registered under, registering it under a free one if it is new. */
  const register = async (handle: FileSystemHandle): Promise<string> => {
    const roots = await load(true);
    for (const [name, known] of roots) if (known.kind === handle.kind && (await known.isSameEntry(handle))) return name;
    let name = handle.name;
    for (let n = 2; roots.has(name); n++) name = handle.kind === "file" ? withSuffix(handle.name, n) : `${handle.name} (${n})`;
    roots.set(name, handle);
    await store.set(KEY, roots);
    return name;
  };

  const rootOf = async (path: string): Promise<{ root: FileSystemHandle; rest: string[]; name: string }> => {
    const roots = await load();
    // a root's name may hold " (2)" but never "/": the first part is the root
    const [name = "", ...rest] = path.split("/");
    const root = roots.get(name) ?? (await load(true)).get(name);
    if (!root) throw new Error(`${path}: the folder "${name}" is not in the library any more; add it again`);
    return { root, rest, name };
  };

  const walk = async (dir: FileSystemDirectoryHandle, parts: readonly string[], create: boolean): Promise<FileSystemDirectoryHandle> => {
    let at = dir;
    for (const part of parts) at = await at.getDirectoryHandle(part, { create });
    return at;
  };

  const fileHandle = async (path: string): Promise<FileSystemFileHandle> => {
    const { root, rest } = await rootOf(path);
    if (root.kind === "file") {
      if (rest.length > 0) throw new Error(`${path}: not in the library`);
      return root as FileSystemFileHandle;
    }
    const name = rest.at(-1);
    if (!name) throw new Error(`${path} is a folder, not a video`);
    return (await walk(root as FileSystemDirectoryHandle, rest.slice(0, -1), false)).getFileHandle(name);
  };

  return {
    async addFolder(dir) {
      const name = await register(dir);
      return (await videosIn(dir)).map((rel) => `${name}/${rel}`);
    },
    addRoot: (dir) => register(dir),
    addFile: (file) => register(file),
    fileHandle,
    file: async (path) => (await fileHandle(path)).getFile(),
    async folder(path, options) {
      const { root, rest, name } = await rootOf(path);
      if (root.kind === "file") throw new Error(`${name} is a single video, not a folder: choose a folder for saved flights in Settings`);
      return walk(root as FileSystemDirectoryHandle, rest, options?.create ?? false);
    },
    root: async (path) => (await rootOf(path)).root,
    roots: () => load(),
  };
}

/** Every video under `dir`, as paths relative to it; `split/` holds our own output and is left out. */
async function videosIn(dir: FileSystemDirectoryHandle, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  const entries: FileSystemHandle[] = [];
  for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) entries.push(entry);
  // the desktop lists in directory order; the browser's order is not defined, so sort
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.kind === "directory" && entry.name.toLowerCase() !== "split") found.push(...(await videosIn(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`)));
    else if (entry.kind === "file" && isVideoPath(entry.name)) found.push(`${prefix}${entry.name}`);
  }
  return found;
}

/** `clip.avi` as `clip (2).avi`. */
function withSuffix(name: string, n: number): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}
