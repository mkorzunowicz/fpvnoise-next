/** What the page and the engine worker say to each other: the desktop's worker protocol, less the paths a browser has not got. */
import type { EncodeOptions, OutputFile } from "@fpvnoise/core";
import type { ScanRequest, WorkProgress } from "@fpvnoise/app-ui/work";

export type WorkerRequest =
  | { id: string; op: "info" }
  | { id: string; op: "probe"; path: string }
  | { id: string; op: "scan"; path: string; request: ScanRequest }
  | { id: string; op: "save"; file: OutputFile; overwrite: boolean; encode?: EncodeOptions }
  | { id: string; op: "encoders" }
  | { id: string; op: "thumbnail"; path: string; atMs: number }
  | { id: string; op: "continuity"; a: string; b: string }
  | { id: string; op: "cancel"; target: string };

export type WorkerReply =
  | { id: string; ok: true; value: unknown }
  | { id: string; ok: false; error: string; cancelled: boolean }
  | { id: string; progress: WorkProgress };

/** What the worker reports about itself; the page adds what it knows (platform, concurrency). */
export interface EngineInfo {
  detectorVersion: string;
  problems: string[];
}
