/**
 * What the shared screens need from the shell they run in: the Electron preload bridge on desktop,
 * the browser's own APIs on the web. A shell implements it once and passes it to `mountApp`.
 */
import type { EncodeOptions, EngineScanResult, MediaInfo, OutputFile, RgbFrame, SaveResult, VideoCodec } from "@fpvnoise/core";
import type { AppInfo, ScanRequest, WorkProgress } from "./work.js";

export interface AppApi {
  info(): Promise<AppInfo>;
  /** Opens the folder picker and returns every video inside, recursively (LIB-02); null if cancelled. */
  pickFolders(): Promise<string[] | null>;
  /**
   * LIB-01: the videos in files and folders dropped on the window (folders recursively). Called
   * synchronously in the drop event, so a browser can still take the items' handles.
   */
  addDropped(data: DataTransfer): Promise<string[]>;
  /** OUT-03: a folder for saved flights, with forward slashes; null if cancelled. */
  pickOutputFolder(): Promise<string | null>;
  stat(path: string): Promise<{ sizeBytes: number; modifiedAt: string } | null>;
  loadLibrary(): Promise<unknown>;
  saveLibrary(data: unknown): Promise<void>;
  probe(path: string): Promise<MediaInfo>;
  /** `id` names the work for progress events and cancel. */
  scan(id: string, path: string, request: ScanRequest): Promise<EngineScanResult>;
  /** `encode` re-encodes instead of stream copy (OUT-15). */
  save(id: string, file: OutputFile, options: { overwrite: boolean; encode?: EncodeOptions }): Promise<SaveResult>;
  /** OUT-15: the encoder that works on this machine for each codec; found once, then remembered. */
  encoders(): Promise<Partial<Record<VideoCodec, string>>>;
  thumbnail(path: string, atMs: number): Promise<RgbFrame>;
  /** LNK-04: how alike the last frame of `a` and the first of `b` are. */
  continuity(a: string, b: string): Promise<number>;
  /** APP-02: the path of a playable preview copy, made and cached on first use. */
  preview(id: string, path: string): Promise<string>;
  cancel(id: string): void;
  onProgress(listener: (id: string, progress: WorkProgress) => void): () => void;
  videoUrl(path: string): string;
}
