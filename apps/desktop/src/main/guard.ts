/**
 * Checks everything the renderer sends before main or the worker acts on it
 * (docs/agents/electron.md). The renderer is untrusted: a path is only usable if it lies inside a
 * folder the user picked (main keeps that list; see grants.json in main).
 */
import path from "node:path";
import { VIDEO_CODECS, type EncodeOptions, type OutputFile, type OutputPart } from "@fpvnoise/core";
import type { ScanRequest } from "../shared/ipc.js";

export class PathGuard {
  private readonly roots = new Set<string>();
  private readonly files = new Set<string>();

  constructor(private readonly options: { caseInsensitive: boolean }) {}

  private key(p: string): string {
    const resolved = path.resolve(p);
    return this.options.caseInsensitive ? resolved.toLowerCase() : resolved;
  }

  allowRoot(dir: string): void {
    this.roots.add(this.key(dir));
  }

  allowFile(file: string): void {
    this.files.add(this.key(file));
  }

  /** The path, resolved, if it may be used; throws otherwise. */
  check(value: unknown): string {
    if (typeof value !== "string") throw new TypeError("a path must be a string");
    if (!path.isAbsolute(value)) throw new TypeError(`path must be absolute: ${JSON.stringify(value)}`);
    const resolved = path.resolve(value);
    const key = this.key(resolved);
    const inside = [...this.roots].some((root) => key.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
    if (!inside && !this.files.has(key)) throw new Error(`path not allowed: ${resolved}`);
    return resolved;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isMs = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export function checkOutputFile(value: unknown, guard: PathGuard): OutputFile {
  if (!isRecord(value)) throw new TypeError("an output file must be an object");
  const parts = value["parts"];
  if (!Array.isArray(parts) || parts.length === 0) throw new TypeError("an output file needs parts");
  return {
    path: guard.check(value["path"]),
    parts: parts.map((p: unknown): OutputPart => {
      if (!isRecord(p) || !isMs(p["startMs"]) || !isMs(p["endMs"]) || p["endMs"] <= p["startMs"]) {
        throw new TypeError("each part needs times with 0 <= startMs < endMs");
      }
      return { source: guard.check(p["source"]), startMs: p["startMs"], endMs: p["endMs"] };
    }),
  };
}

/** OUT-15: the re-encode choice; undefined means stream copy. */
export function checkEncode(value: unknown): EncodeOptions | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new TypeError("an encode choice must be an object");
  const codec = VIDEO_CODECS.find((c) => c === value["codec"]);
  if (!codec) throw new TypeError(`codec must be one of ${VIDEO_CODECS.join(", ")}`);
  const kbps = value["videoKbps"];
  if (!Number.isInteger(kbps) || (kbps as number) < 100 || (kbps as number) > 200_000) throw new TypeError("videoKbps must be a whole number from 100 to 200000");
  const height = value["maxHeight"];
  if (height !== undefined && (!Number.isInteger(height) || (height as number) < 144 || (height as number) > 4_320)) {
    throw new TypeError("maxHeight must be a whole number from 144 to 4320");
  }
  return { codec, videoKbps: kbps as number, ...(height !== undefined ? { maxHeight: height as number } : {}) };
}

export function checkScanRequest(value: unknown): ScanRequest {
  if (!isRecord(value) || !isRecord(value["postProcess"])) throw new TypeError("a scan request needs stepMs and postProcess");
  const stepMs = value["stepMs"];
  if (!isMs(stepMs) || stepMs < 40 || stepMs > 600_000) throw new TypeError("stepMs must be between 40 and 600000");
  const pp = value["postProcess"];
  const field = (name: string): number => {
    const v = pp[name];
    if (!isMs(v) || v > 600_000) throw new TypeError(`${name} must be between 0 and 600000`);
    return v;
  };
  return {
    stepMs,
    postProcess: { bridgeGapMs: field("bridgeGapMs"), minSegmentMs: field("minSegmentMs"), padBeforeMs: field("padBeforeMs"), padAfterMs: field("padAfterMs") },
  };
}
