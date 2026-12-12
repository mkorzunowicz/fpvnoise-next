/**
 * The one contract between the renderer and the main process (docs/agents/electron.md): channel
 * names and payload types, imported by both sides. The preload script exposes `DesktopApi` as
 * `window.fpvnoise`; nothing else crosses.
 */
import type { EngineScanResult, MediaInfo, OutputFile, PostProcessSettings, RgbFrame, SaveResult, ScanProgress } from "@fpvnoise/core";

export const CHANNELS = {
  info: "app:info",
  pickFolders: "app:pick-folders",
  addDropped: "app:add-dropped",
  stat: "app:stat",
  loadLibrary: "library:load",
  saveLibrary: "library:save",
  probe: "engine:probe",
  scan: "engine:scan",
  save: "engine:save",
  thumbnail: "engine:thumbnail",
  continuity: "engine:continuity",
  pickOutputFolder: "app:pick-output-folder",
  preview: "engine:preview",
  cancel: "engine:cancel",
  progress: "engine:progress",
} as const;

/** Served by main from files in the library only, with range requests so seeking works. */
export const VIDEO_SCHEME = "fpv-video";

export interface AppInfo {
  detectorVersion: string;
  /** "win32", "darwin", "linux": decides whether paths ignore case (LIB-04). */
  platform: string;
  /** Things that do not work in this run, e.g. stage 2 missing (CLS-14). Shown to the user. */
  problems: string[];
}

export interface ScanRequest {
  stepMs: number;
  postProcess: PostProcessSettings;
}

export type WorkProgress =
  | { kind: "scan"; progress: ScanProgress }
  | { kind: "save"; doneMs: number; totalMs: number }
  | { kind: "preview"; doneMs: number; durationMs: number };

export interface DesktopApi {
  info(): Promise<AppInfo>;
  /** Opens the folder picker and returns every video inside, recursively (LIB-02); null if cancelled. */
  pickFolders(): Promise<string[] | null>;
  /** LIB-01: the videos in files and folders dropped on the window (folders recursively); their folders are opened to the app. */
  addDropped(files: readonly File[]): Promise<string[]>;
  /** OUT-03: a folder for saved flights, with forward slashes; null if cancelled. */
  pickOutputFolder(): Promise<string | null>;
  stat(path: string): Promise<{ sizeBytes: number; modifiedAt: string } | null>;
  loadLibrary(): Promise<unknown>;
  saveLibrary(data: unknown): Promise<void>;
  probe(path: string): Promise<MediaInfo>;
  /** `id` names the work for progress events and cancel. */
  scan(id: string, path: string, request: ScanRequest): Promise<EngineScanResult>;
  save(id: string, file: OutputFile, overwrite: boolean): Promise<SaveResult>;
  thumbnail(path: string, atMs: number): Promise<RgbFrame>;
  /** LNK-04: how alike the last frame of `a` and the first of `b` are. */
  continuity(a: string, b: string): Promise<number>;
  /** APP-02: the path of a playable preview copy, made and cached on first use. */
  preview(id: string, path: string): Promise<string>;
  cancel(id: string): void;
  onProgress(listener: (id: string, progress: WorkProgress) => void): () => void;
  videoUrl(path: string): string;
}

/** Messages between main and the scan worker. */
export type WorkerRequest =
  | { id: string; op: "info" }
  | { id: string; op: "probe"; path: string }
  | { id: string; op: "scan"; path: string; request: ScanRequest }
  | { id: string; op: "save"; file: OutputFile; overwrite: boolean }
  | { id: string; op: "thumbnail"; path: string; atMs: number }
  | { id: string; op: "continuity"; a: string; b: string }
  | { id: string; op: "preview"; path: string; dest: string }
  | { id: string; op: "cancel"; target: string };

export type WorkerReply =
  | { id: string; ok: true; value: unknown }
  | { id: string; ok: false; error: string; cancelled: boolean }
  | { id: string; progress: WorkProgress };
