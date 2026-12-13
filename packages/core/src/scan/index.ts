/**
 * Scanning a video for noise: a coarse pass every `stepMs`, a closer look around kept samples that
 * nearly got cut, then bisection between any two neighbouring samples that disagree, down to one
 * frame. Spec: docs/specs/02-detection.md.
 */
import type { FrameLabel, FrameVerdict, MediaInfo, ScanInfo, Timeline } from "../model.js";
import type { CancelSignal, FrameRequest, FrameSource, RgbFrame } from "../ports.js";

/** Frames are delivered at this height for the classifier. CLS-01. */
export const CLASSIFIER_FRAME_HEIGHT = 480;

/** Coarse samples asked for at once: a batch holds `count` frames per sample (about 1 MB each at 480p) until each is judged. */
const COARSE_BATCH = 16;

const isKept = (label: FrameLabel): boolean => label === "clean" || label === "breakup";

const SUSPICIOUS_P_NOISE = 0.5;

/** DET-14: kept, but with pNoise of 0.5 or more: the scan looks closer around it, and TL-08 outlines it. */
export const isSuspicious = (verdict: Pick<FrameVerdict, "label" | "pNoise">): boolean =>
  isKept(verdict.label) && verdict.pNoise >= SUSPICIOUS_P_NOISE;
/** DET-14: the closer look samples every `stepMs / CLOSER_DIVISOR`. */
const CLOSER_DIVISOR = 5;

export interface ScanDeps {
  source: FrameSource;
  classify: (frames: RgbFrame[], signal?: CancelSignal) => Promise<FrameVerdict>;
}

export interface ScanProgress {
  phase: "coarse" | "refine";
  /** Everything before this time is decided. Never decreases. */
  doneMs: number;
  durationMs: number;
}

export interface ScanOptions {
  /** Coarse step. Larger is faster but can miss anything shorter than it. */
  stepMs: number;
  signal?: CancelSignal;
  onProgress?: (progress: ScanProgress) => void;
  /** Called with each kept range as soon as both its ends are known. DET-08. */
  onSegment?: (segment: RawSegment) => void;
}

/** Thrown when a scan is cancelled. The caller keeps its previous timeline (DET-07). */
export class ScanCancelledError extends Error {
  override name = "ScanCancelledError";
  constructor(uri: string) {
    super(`scan of ${uri} was cancelled`);
  }
}

/** A kept range before post-processing (bridging, minimum length, padding). Half-open. */
export interface RawSegment {
  startMs: number;
  endMs: number;
}

export interface ScanVerdict {
  timeMs: number;
  label: FrameLabel;
  pNoise: number;
  stage: FrameVerdict["stage"];
}

export interface ScanResult {
  media: MediaInfo;
  /** Kept ranges exactly as detected. Post-processing turns them into a timeline. DET-04. */
  segments: RawSegment[];
  /** Every classified frame, sorted by time: the scan's confidence strip (TL-08). */
  verdicts: ScanVerdict[];
}

interface Sample {
  timeMs: number;
  kept: boolean;
  /** Kept, but close enough to noise that the coarse step may have stepped over some (DET-14). */
  suspicious: boolean;
}

export async function scanVideo(uri: string, deps: ScanDeps, options: ScanOptions): Promise<ScanResult> {
  const { source, classify } = deps;
  const { stepMs, signal, onProgress, onSegment } = options;
  const media = await source.probe(uri, signal);
  const { durationMs } = media;
  const verdicts: ScanVerdict[] = [];
  const segments: RawSegment[] = [];

  const request = (timeMs: number): FrameRequest => ({ timeMs, height: CLASSIFIER_FRAME_HEIGHT, count: 2 });

  const judge = async (timeMs: number, frames: RgbFrame[]): Promise<Sample> => {
    if (signal?.aborted) throw new ScanCancelledError(uri);
    const frame = frames[0];
    if (!frame) throw new Error(`no frame at ${timeMs} ms in ${uri}`);
    const verdict = await classify(frames, signal);
    verdicts.push({ timeMs: frame.timeMs, label: verdict.label, pNoise: verdict.pNoise, stage: verdict.stage });
    return { timeMs: frame.timeMs, kept: isKept(verdict.label), suspicious: isSuspicious(verdict) };
  };

  const sample = async (timeMs: number): Promise<Sample> => {
    if (signal?.aborted) throw new ScanCancelledError(uri);
    return judge(timeMs, await source.frames(uri, request(timeMs), signal));
  };

  /** The frames of a batch of samples. Its rejection is handled where it is awaited, by `received`. */
  const fetchBatch = (times: readonly number[]): Promise<RgbFrame[][]> => {
    const frames = source.framesAt(uri, times.map(request), signal);
    frames.catch(() => undefined);
    return frames;
  };
  /** A fetched batch; a fetch that failed because the scan was cancelled says so (DET-07). */
  const received = async (batch: Promise<RgbFrame[][]>): Promise<RgbFrame[][]> => {
    try {
      return await batch;
    } catch (e) {
      throw signal?.aborted ? new ScanCancelledError(uri) : e;
    }
  };

  /** First frame after `from` whose state is `to`'s, assuming one change between them. */
  const bisect = async (from: Sample, to: Sample): Promise<number> => {
    let lo = from.timeMs;
    let hi = to.timeMs;
    for (;;) {
      const mid = Math.floor((lo + hi) / 2);
      if (mid <= lo) return hi;
      const s = await sample(mid);
      if (s.timeMs >= hi) return hi;
      // the frame returned may start before `mid` (FFmpeg gives the frame on screen at a time): moving
      // lo to at least `mid` keeps every step narrowing the range, so the search always ends
      if (s.kept === from.kept) lo = Math.max(s.timeMs, mid);
      else hi = s.timeMs;
      onProgress?.({ phase: "refine", doneMs: lo, durationMs });
    }
  };

  const keep = (segment: RawSegment): void => {
    segments.push(segment);
    onSegment?.(segment);
  };

  // Coarse pass, always ending on the last frame; each change of state is refined on the spot.
  // floor, not round: DET-02 wants integer ms, and a seek just past the last frame finds nothing
  const lastFrameMs = Math.max(0, Math.floor(durationMs - media.frameDurationMs));
  const times: number[] = [];
  for (let t = 0; t < lastFrameMs; t += stepMs) times.push(t);
  times.push(lastFrameMs);

  // the coarse samples come in batches (one process per batch on desktop); the next batch is
  // fetched while this one is classified and bisected
  const batches: number[][] = [];
  for (let i = 0; i < times.length; i += COARSE_BATCH) batches.push(times.slice(i, i + COARSE_BATCH));

  let prev: Sample | null = null;
  let keptSince: number | null = null;

  /** Takes the next sample in time order: a change of state since the previous one is bisected on the spot. */
  const visit = async (next: Sample): Promise<void> => {
    if (prev === null) {
      if (next.kept) keptSince = 0;
    } else if (next.timeMs === prev.timeMs) {
      return;
    } else if (next.kept !== prev.kept) {
      const boundaryMs = await bisect(prev, next);
      if (next.kept) {
        keptSince = boundaryMs;
      } else if (keptSince !== null) {
        keep({ startMs: keptSince, endMs: boundaryMs });
        keptSince = null;
      }
    }
    onProgress?.({ phase: "coarse", doneMs: next.timeMs, durationMs });
    prev = next;
  };
  // read through a call: TypeScript cannot see `visit` assign `prev`, and would narrow it to null
  const previous = (): Sample | null => prev;

  /** DET-14: samples every `stepMs / CLOSER_DIVISOR` strictly between two times, visited in order. */
  // at least one frame apart: closer than that, two times would ask for the same frame
  const closerStepMs = Math.max(Math.ceil(media.frameDurationMs), Math.round(stepMs / CLOSER_DIVISOR));
  const lookCloser = async (fromMs: number, toMs: number): Promise<void> => {
    const times: number[] = [];
    for (let t = fromMs + closerStepMs; t < toMs; t += closerStepMs) times.push(t);
    if (times.length === 0) return;
    const frames = await received(fetchBatch(times));
    for (const [i, t] of times.entries()) {
      const sample = await judge(t, frames[i] ?? []);
      frames[i] = []; // judged: let its frames go
      await visit(sample);
    }
  };

  let pending = fetchBatch(batches[0] ?? []);
  for (const [b, batch] of batches.entries()) {
    const frames = await received(pending);
    const following = batches[b + 1];
    if (following) pending = fetchBatch(following);
    for (const [i, t] of batch.entries()) {
      const next = await judge(t, frames[i] ?? []);
      frames[i] = []; // judged: let its frames go (they are large)
      const before = previous();
      if (next.suspicious && before !== null) await lookCloser(before.timeMs, next.timeMs);
      await visit(next);
      const nextCoarseMs = batch[i + 1] ?? following?.[0];
      if (next.suspicious && nextCoarseMs !== undefined) await lookCloser(next.timeMs, nextCoarseMs);
    }
  }
  if (keptSince !== null) keep({ startMs: keptSince, endMs: durationMs });
  onProgress?.({ phase: "coarse", doneMs: durationMs, durationMs });

  verdicts.sort((a, b) => a.timeMs - b.timeMs);
  return { media, segments, verdicts };
}

/** Post-processing of raw segments into a timeline. Settings table in docs/specs/02-detection.md. */
export interface PostProcessSettings {
  /** Noise shorter than this between two kept segments is kept too. */
  bridgeGapMs: number;
  /** Kept segments shorter than this, after bridging, are dropped. */
  minSegmentMs: number;
  padBeforeMs: number;
  padAfterMs: number;
}

export const DEFAULT_POST_PROCESS: PostProcessSettings = {
  bridgeGapMs: 1_500,
  minSegmentMs: 3_000,
  padBeforeMs: 0,
  padAfterMs: 0,
};

/** Joins sorted ranges whose gap is under `gapMs` (or that touch, when it is 0). */
function joinClose(segments: readonly RawSegment[], gapMs: number): RawSegment[] {
  const joined: RawSegment[] = [];
  for (const s of segments) {
    const last = joined.at(-1);
    if (last && s.startMs - last.endMs <= gapMs) last.endMs = Math.max(last.endMs, s.endMs);
    else joined.push({ startMs: s.startMs, endMs: s.endMs });
  }
  return joined;
}

/**
 * DET-04: bridge gaps, then drop short segments, then pad. Padding is clamped to the video, and
 * segments whose padding meets become one: two touching parts would only add a cut.
 * Pure, so changing a setting re-runs this on the kept raw segments without a new scan.
 */
export function toTimeline(
  raw: readonly RawSegment[],
  durationMs: number,
  settings: PostProcessSettings,
  scan?: ScanInfo,
): Timeline {
  const sorted = [...raw].sort((a, b) => a.startMs - b.startMs);
  const bridged = joinClose(sorted, Math.max(0, settings.bridgeGapMs - 1));
  const long = bridged.filter((s) => s.endMs - s.startMs >= settings.minSegmentMs);
  const padded = long.map((s) => ({
    startMs: Math.max(0, s.startMs - settings.padBeforeMs),
    endMs: Math.min(durationMs, s.endMs + settings.padAfterMs),
  }));
  const segments = joinClose(padded, 0).map((s) => ({ ...s, origin: "detected" as const }));
  return { durationMs, segments, ...(scan ? { scan } : {}), edited: false };
}
