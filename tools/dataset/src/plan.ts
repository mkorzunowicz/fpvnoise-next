import type { FrameLabel } from "@fpvnoise/core";

/** Recorders whose footage the dataset draws from. Each is a different look of noise. */
export type SourceKind = "orqa" | "pict-mp4" | "pict-avi" | "dvr-dated";

const SOURCE_PATTERNS: readonly (readonly [RegExp, SourceKind])[] = [
  [/^ORQA\d+\.mp4$/i, "orqa"],
  [/^PICT\d+\.mp4$/i, "pict-mp4"],
  [/^PICT\d+\.avi$/i, "pict-avi"],
  [/^\d{2}-\d{2}-\d{2} \d{2}_\d{2}_\d{2}\.mp4$/i, "dvr-dated"],
];

/** The hardware behind each source, as far as the owner of the footage remembers it (DS-03). */
export const SOURCE_HARDWARE: Readonly<Record<SourceKind, string>> = {
  orqa: "Orqa goggles, built-in DVR",
  "pict-mp4": "Eachine EV100 goggles with an add-on DVR",
  "pict-avi": "Eachine EV100 goggles with an add-on DVR",
  "dvr-dated": "unbranded Chinese DVR receiver with antenna",
};

/** Which analog recorder made this file, by its name; null for anything else (phones, HD cameras, edits). */
export function sourceOf(fileName: string): SourceKind | null {
  for (const [pattern, kind] of SOURCE_PATTERNS) {
    if (pattern.test(fileName)) return kind;
  }
  return null;
}

/** The pre-labeler's verdict on the frame pair starting at `timeMs`. */
export interface PairVerdict {
  readonly timeMs: number;
  readonly label: FrameLabel;
  readonly pNoise: number;
}

export interface LabelRange {
  readonly startMs: number;
  readonly endMs: number;
  readonly label: FrameLabel;
}

/** Runs of equal verdicts as ranges covering the whole video; a boundary lies halfway between two differing samples. */
export function rangesFromVerdicts(verdicts: readonly PairVerdict[], durationMs: number): LabelRange[] {
  const ranges: LabelRange[] = [];
  let startMs = 0;
  verdicts.forEach((v, i) => {
    const next = verdicts[i + 1];
    if (next && next.label === v.label) return;
    const endMs = next ? (v.timeMs + next.timeMs) / 2 : durationMs;
    ranges.push({ startMs, endMs, label: v.label });
    startMs = endMs;
  });
  return ranges;
}

export type SampleReason = "noise" | "blank" | "clean" | "unsure";

export interface PickedSample {
  readonly timeMs: number;
  readonly label: FrameLabel;
  readonly reason: SampleReason;
}

export interface PickOptions {
  /** Clean frames taken per video, spread evenly. */
  readonly cleanPerVideo: number;
  /** Most frames taken from one noise or blank run. */
  readonly maxPerRun: number;
  /** Most noise and blank frames taken from one video, spread across its runs. No cap when absent. */
  readonly maxRunSamplesPerVideo?: number;
  /** Clean verdicts with the highest pNoise, added for review. */
  readonly unsurePerVideo: number;
  /** Clean frames this close to a label change are not taken as clean. */
  readonly marginMs: number;
}

/** Up to `count` items spread evenly over `items`, first and last included. */
function spread<T>(items: readonly T[], count: number): T[] {
  if (count <= 0 || items.length === 0) return [];
  if (items.length <= count) return [...items];
  if (count === 1) return [items[Math.floor((items.length - 1) / 2)] as T];
  return Array.from({ length: count }, (_, i) => items[Math.floor((i * (items.length - 1)) / (count - 1))] as T);
}

export const UNSURE_P_NOISE = 0.2;

/** Which pre-labeled frames to keep as dataset samples, in time order. */
export function pickSamples(verdicts: readonly PairVerdict[], options: PickOptions): PickedSample[] {
  let picked: PickedSample[] = [];
  const boundaries: number[] = [];

  let run: PairVerdict[] = [];
  const closeRun = () => {
    const label = run[0]?.label;
    if (label === "noise" || label === "blank") {
      for (const v of spread(run, options.maxPerRun)) picked.push({ timeMs: v.timeMs, label, reason: label });
    }
    run = [];
  };
  verdicts.forEach((v, i) => {
    const prev = verdicts[i - 1];
    if (prev && prev.label !== v.label) {
      boundaries.push((prev.timeMs + v.timeMs) / 2);
      closeRun();
    }
    run.push(v);
  });
  closeRun();
  if (options.maxRunSamplesPerVideo !== undefined) picked = spread(picked, options.maxRunSamplesPerVideo);

  const farFromBoundary = (v: PairVerdict) => boundaries.every((b) => Math.abs(v.timeMs - b) > options.marginMs);
  const clean = verdicts.filter((v) => v.label === "clean");
  const steadyClean = clean.filter((v) => v.pNoise < UNSURE_P_NOISE && farFromBoundary(v));
  for (const v of spread(steadyClean, options.cleanPerVideo)) {
    picked.push({ timeMs: v.timeMs, label: "clean", reason: "clean" });
  }

  const unsure = clean
    .filter((v) => v.pNoise >= UNSURE_P_NOISE)
    .sort((a, b) => b.pNoise - a.pNoise || a.timeMs - b.timeMs)
    .slice(0, options.unsurePerVideo);
  for (const v of unsure) picked.push({ timeMs: v.timeMs, label: "clean", reason: "unsure" });

  return picked.sort((a, b) => a.timeMs - b.timeMs);
}

export type Split = "train" | "val" | "test";

/** FNV-1a: a stable, platform-free ordering key. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * DS-04: whole videos go to one split. Each source gives one test and one val video; the rest train.
 * Splits in `previous` are kept (a video never changes split behind your back); new videos fill a
 * source's missing test or val slot, then train.
 */
export function assignSplits(
  videos: readonly { readonly path: string; readonly source: string }[],
  previous: ReadonlyMap<string, Split> = new Map(),
): Map<string, Split> {
  const bySource = new Map<string, string[]>();
  for (const v of videos) bySource.set(v.source, [...(bySource.get(v.source) ?? []), v.path]);

  const splits = new Map<string, Split>();
  for (const paths of bySource.values()) {
    const kept = paths.filter((p) => previous.has(p));
    for (const p of kept) splits.set(p, previous.get(p) as Split);
    const missing = (["test", "val"] as const).filter((s) => !kept.some((p) => previous.get(p) === s));
    const fresh = paths.filter((p) => !previous.has(p)).sort((a, b) => hash(a) - hash(b) || a.localeCompare(b));
    fresh.forEach((path, i) => splits.set(path, missing[i] ?? "train"));
  }
  return splits;
}
