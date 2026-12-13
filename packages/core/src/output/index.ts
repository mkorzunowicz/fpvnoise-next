/**
 * The output plan: which files to write, each an ordered list of parts (docs/specs/06-output.md).
 * Pure: the whole plan is built and checked before any file is written (OUT-01, OUT-02).
 */
import type { LibraryEntry, OutputFile, OutputPart, VideoCodec } from "../model.js";

/** The codecs a flight can be re-encoded to (OUT-15), in the order a UI offers them. */
export const VIDEO_CODECS: readonly VideoCodec[] = ["h264", "hevc", "av1"];

export interface PlanOptions {
  /** OUT-03: every file goes here instead of `split/` next to its first source. Forward slashes. */
  outputDir?: string;
  /** OUT-04: file name without extension; {name} is the first source's name, {n} the flight number. */
  namePattern?: string;
  /** OUT-15: the extension of re-encoded files (".mp4"); stream copy keeps the source's. */
  extension?: string;
  /** OUT-18: also list the flights the user left out, marked `skipped`, so a UI can offer them back. */
  includeSkipped?: boolean;
  /** Plan only the flights with a part from one of these videos. */
  only?: readonly string[];
}

export type OutputPlan = { ok: true; files: OutputFile[] } | { ok: false; reason: string };

function splitPath(path: string): { dir: string; stem: string; ext: string } {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const dir = slash >= 0 ? path.slice(0, slash).replaceAll("\\", "/") : ".";
  const base = path.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? { dir, stem: base.slice(0, dot), ext: base.slice(dot) } : { dir, stem: base, ext: "" };
}

/** Why `a` cannot continue into `b` by stream copy (LNK-02), or null. */
function incompatible(a: LibraryEntry, b: LibraryEntry): string | null {
  const ma = a.media;
  const mb = b.media;
  if (!ma || !mb) return "is not probed";
  if (ma.container !== mb.container || ma.codec !== mb.codec) return `is ${mb.container}/${mb.codec}, not ${ma.container}/${ma.codec}`;
  if (ma.width !== mb.width || ma.height !== mb.height) return `differs in size: ${ma.width}x${ma.height} against ${mb.width}x${mb.height}`;
  return null;
}

/** Checks every link before planning (OUT-02, LNK-07). */
function checkLinks(byPath: ReadonlyMap<string, LibraryEntry>): string | null {
  const linkedFrom = new Map<string, string>();
  for (const e of byPath.values()) {
    if (e.next === undefined) continue;
    const next = byPath.get(e.next);
    if (!next) return `${e.path} links to ${e.next}, which is not in the library`;
    if (!next.timeline) return `${e.path} links to ${e.next}, but ${next.path} is not scanned`;
    const why = incompatible(e, next);
    if (why) return `${e.path} cannot be joined to ${next.path}: it ${why}`;
    const other = linkedFrom.get(e.next);
    if (other) return `${e.next} is linked from both ${other} and ${e.path}`;
    linkedFrom.set(e.next, e.path);
  }
  for (const start of byPath.values()) {
    const seen = new Set<string>([start.path]);
    for (let e = start.next === undefined ? undefined : byPath.get(start.next); e; e = e.next === undefined ? undefined : byPath.get(e.next)) {
      if (seen.has(e.path)) return `the links from ${start.path} form a cycle`;
      seen.add(e.path);
    }
  }
  return null;
}

export const DEFAULT_NAME_PATTERN = "{name}_{n}";

/** Why a name pattern cannot be used, or null. It must number the flights and stay a plain file name. */
export function checkNamePattern(pattern: string): string | null {
  if (pattern.trim() === "") return "the file name pattern is empty";
  if (!pattern.includes("{n}")) return "the file name pattern needs {n}, or flights from one video would share a name";
  if (/[/\\:*?"<>|]/.test(pattern) || pattern.includes("..")) return "the file name pattern cannot hold / \\ : * ? \" < > | or ..";
  return null;
}

export function planOutput(library: readonly LibraryEntry[], options: PlanOptions = {}): OutputPlan {
  const pattern = options.namePattern ?? DEFAULT_NAME_PATTERN;
  const badPattern = checkNamePattern(pattern);
  if (badPattern) return { ok: false, reason: badPattern };
  const byPath = new Map(library.map((e) => [e.path, e]));
  const problem = checkLinks(byPath);
  if (problem) return { ok: false, reason: problem };

  // a video's first segment continues a flight when a scanned video with segments links to it
  const continued = new Set(
    library.filter((e) => e.next !== undefined && (e.timeline?.segments.length ?? 0) > 0).map((e) => e.next as string),
  );
  const only = options.only ? new Set(options.only) : null;
  const files: OutputFile[] = [];

  for (const e of library) {
    const segments = e.timeline?.segments ?? [];
    const { dir, stem, ext } = splitPath(e.path);
    let n = 0;
    segments.forEach((s, i) => {
      if (i === 0 && continued.has(e.path)) return;
      const parts: OutputPart[] = [{ source: e.path, startMs: s.startMs, endMs: s.endMs }];
      // LNK-07, LNK-08: a flight ending on a video's last segment continues into the linked video
      let at = e;
      let lastIndex = i;
      while (lastIndex === (at.timeline?.segments.length ?? 0) - 1 && at.next !== undefined) {
        const next = byPath.get(at.next) as LibraryEntry;
        const first = next.timeline?.segments[0];
        if (!first) break;
        parts.push({ source: next.path, startMs: first.startMs, endMs: first.endMs });
        at = next;
        lastIndex = 0;
      }
      n += 1; // OUT-18: a skipped flight keeps its number, so the others' names do not change
      if (s.skip && !options.includeSkipped) return;
      if (only && !parts.some((p) => only.has(p.source))) return;
      const name = pattern.replaceAll("{name}", stem).replaceAll("{n}", String(n));
      const path = `${options.outputDir ?? `${dir}/split`}/${name}${options.extension ?? ext}`;
      files.push(s.skip ? { path, parts, skipped: true } : { path, parts });
    });
  }
  return { ok: true, files };
}
