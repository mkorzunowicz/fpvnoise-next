/**
 * Library rules that every app shares: which files are videos, how paths are compared, the order
 * videos are listed and processed in, and reading the saved library (docs/specs/01-library.md).
 */
import type { JoinCheck, LibraryEntry, LibraryFile } from "../model.js";

/** LIB-03. */
export const VIDEO_EXTENSIONS: readonly string[] = [".mp4", ".mov", ".avi", ".ts", ".mkv"];

export function isVideoPath(path: string): boolean {
  const lower = path.toLowerCase();
  return VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext) && lower.length > ext.length);
}

/** Forward slashes, no empty or "." parts, ".." resolved. */
function normalisePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.replaceAll("\\", "/").split("/")) {
    if (part === "." || (part === "" && parts.length > 0)) continue;
    if (part === ".." && parts.length > 1) parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

/** LIB-04: the same file? Windows and macOS file systems ignore case; Linux does not. */
export function samePath(a: string, b: string, options: { caseInsensitive: boolean }): boolean {
  const key = (p: string): string => (options.caseInsensitive ? normalisePath(p).toLowerCase() : normalisePath(p));
  return key(a) === key(b);
}

const chunks = (s: string): string[] => s.toLowerCase().match(/\d+|\D+/g) ?? [];

/** LIB-06: natural order, so ORQA0010 follows ORQA0009. Digit runs compare by value, at any length. */
export function naturalCompare(a: string, b: string): number {
  const ca = chunks(a);
  const cb = chunks(b);
  for (let i = 0; i < Math.min(ca.length, cb.length); i++) {
    const x = ca[i] as string;
    const y = cb[i] as string;
    if (x === y) continue;
    const dx = /^\d/.test(x);
    const dy = /^\d/.test(y);
    if (dx && dy) {
      const vx = x.replace(/^0+(?=\d)/, "");
      const vy = y.replace(/^0+(?=\d)/, "");
      if (vx.length !== vy.length) return vx.length - vy.length;
      if (vx !== vy) return vx < vy ? -1 : 1;
      return x.length - y.length; // same value: fewer leading zeros first
    }
    if (dx !== dy) return dx ? -1 : 1; // numbers before words
    return x < y ? -1 : 1;
  }
  return ca.length - cb.length;
}

function invalid(field: string, why: string): Error {
  return new TypeError(`invalid library file: ${field} ${why}`);
}

function parseEntry(value: unknown, i: number): LibraryEntry {
  const at = `entries[${i}]`;
  if (typeof value !== "object" || value === null) throw invalid(at, "must be an object");
  const o = value as Record<string, unknown>;
  if (typeof o["path"] !== "string" || o["path"] === "") throw invalid(`${at}.path`, "must be a non-empty string");
  if (typeof o["sizeBytes"] !== "number") throw invalid(`${at}.sizeBytes`, "must be a number");
  if (typeof o["modifiedAt"] !== "string") throw invalid(`${at}.modifiedAt`, "must be a string");
  if (o["next"] !== undefined && typeof o["next"] !== "string") throw invalid(`${at}.next`, "must be a string");
  if (o["checkNext"] !== undefined && (!isJoinCheck(o["checkNext"]) || o["next"] === undefined)) {
    throw invalid(`${at}.checkNext`, "must be a recordedApart or datesOnly reason, with next");
  }
  const timeline = o["timeline"];
  if (timeline !== undefined) {
    const t = timeline as Record<string, unknown> | null;
    if (typeof t !== "object" || t === null || !Array.isArray(t["segments"]) || typeof t["durationMs"] !== "number") {
      throw invalid(`${at}.timeline`, "must have durationMs and segments");
    }
    for (const [k, s] of (t["segments"] as unknown[]).entries()) {
      const seg = s as Record<string, unknown> | null;
      if (typeof seg !== "object" || seg === null || typeof seg["startMs"] !== "number" || typeof seg["endMs"] !== "number") {
        throw invalid(`${at}.timeline.segments[${k}]`, "must have startMs and endMs");
      }
      if (seg["skip"] !== undefined && seg["skip"] !== true) throw invalid(`${at}.timeline.segments[${k}].skip`, "must be true when present (OUT-18)");
    }
    const raw = t["raw"];
    if (raw !== undefined) {
      if (!Array.isArray(raw)) throw invalid(`${at}.timeline.raw`, "must be an array");
      for (const [k, r] of raw.entries()) {
        const range = r as Record<string, unknown> | null;
        if (typeof range !== "object" || range === null || typeof range["startMs"] !== "number" || typeof range["endMs"] !== "number") {
          throw invalid(`${at}.timeline.raw[${k}]`, "must have startMs and endMs");
        }
      }
    }
  }
  // the shape is checked field by field above; media and error are informational
  return o as unknown as LibraryEntry;
}

/** LIB-12: a saved library, checked. Throws a TypeError naming the bad field. */
export function parseLibraryFile(json: unknown): LibraryFile {
  if (typeof json !== "object" || json === null) throw invalid("file", "must be an object");
  const o = json as Record<string, unknown>;
  if (o["format"] !== "fpvnoise-library") throw invalid("format", `is ${JSON.stringify(o["format"])}, expected "fpvnoise-library"`);
  if (o["version"] !== 1) throw invalid("version", `is version ${String(o["version"])}; this app reads version 1`);
  if (!Array.isArray(o["entries"])) throw invalid("entries", "must be an array");
  return { format: "fpvnoise-library", version: 1, entries: o["entries"].map(parseEntry) };
}

/** LNK-06: a saved reason to check a join. */
function isJoinCheck(value: unknown): value is JoinCheck {
  const c = value as Record<string, unknown> | null;
  if (typeof c !== "object" || c === null) return false;
  return (c["kind"] === "recordedApart" && typeof c["gapMs"] === "number") || (c["kind"] === "datesOnly" && typeof c["similarity"] === "number");
}
