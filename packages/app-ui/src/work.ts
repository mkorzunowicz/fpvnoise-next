/**
 * What every shell and its engine host exchange about long work (scans, saves, previews), without
 * the DOM: the desktop's main process and scan worker import it too.
 */
import type { PostProcessSettings, RawSegment, ScanProgress } from "@fpvnoise/core";

export interface AppInfo {
  detectorVersion: string;
  /** "win32", "darwin", "linux" or "web": paths ignore case on the first two only (LIB-04). */
  platform: string;
  /** Things that do not work in this run, e.g. stage 2 missing (CLS-14). Shown to the user. */
  problems: string[];
  /** DET-11: videos scanned at once on this machine. */
  scanConcurrency: number;
}

export interface ScanRequest {
  stepMs: number;
  postProcess: PostProcessSettings;
}

export type WorkProgress =
  | { kind: "scan"; progress: ScanProgress }
  | { kind: "segment"; segment: RawSegment }
  | { kind: "save"; doneMs: number; totalMs: number }
  | { kind: "preview"; doneMs: number; durationMs: number };
