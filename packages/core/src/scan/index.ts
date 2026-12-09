/**
 * Scanning a video for noise: a coarse pass every `stepMs`, then bisection between any two
 * neighbouring samples that disagree, down to one frame. Spec: docs/specs/02-detection.md.
 */
import type { FrameLabel, FrameVerdict, MediaInfo } from "../model.js";
import type { CancelSignal, FrameSource, RgbFrame } from "../ports.js";

/** Frames are delivered at this height for the classifier. CLS-01. */
export const CLASSIFIER_FRAME_HEIGHT = 480;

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
}

const isKept = (label: FrameLabel): boolean => label === "clean" || label === "breakup";

export async function scanVideo(uri: string, deps: ScanDeps, options: ScanOptions): Promise<ScanResult> {
  const { source, classify } = deps;
  const { stepMs, signal, onProgress, onSegment } = options;
  const media = await source.probe(uri, signal);
  const { durationMs } = media;
  const verdicts: ScanVerdict[] = [];
  const segments: RawSegment[] = [];

  const sample = async (timeMs: number): Promise<Sample> => {
    if (signal?.aborted) throw new ScanCancelledError(uri);
    const frames = await source.frames(uri, { timeMs, height: CLASSIFIER_FRAME_HEIGHT, count: 2 }, signal);
    const frame = frames[0];
    if (!frame) throw new Error(`no frame at ${timeMs} ms in ${uri}`);
    const verdict = await classify(frames, signal);
    verdicts.push({ timeMs: frame.timeMs, label: verdict.label, pNoise: verdict.pNoise });
    return { timeMs: frame.timeMs, kept: isKept(verdict.label) };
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
      if (s.kept === from.kept) lo = s.timeMs;
      else hi = s.timeMs;
      onProgress?.({ phase: "refine", doneMs: lo, durationMs });
    }
  };

  const keep = (segment: RawSegment): void => {
    segments.push(segment);
    onSegment?.(segment);
  };

  // Coarse pass, always ending on the last frame; each change of state is refined on the spot.
  const lastFrameMs = Math.max(0, durationMs - media.frameDurationMs);
  const times: number[] = [];
  for (let t = 0; t < lastFrameMs; t += stepMs) times.push(t);
  times.push(lastFrameMs);

  let prev: Sample | null = null;
  let keptSince: number | null = null;
  for (const t of times) {
    const next = await sample(t);
    if (prev === null) {
      if (next.kept) keptSince = 0;
    } else if (next.timeMs === prev.timeMs) {
      continue;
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
  }
  if (keptSince !== null) keep({ startMs: keptSince, endMs: durationMs });
  onProgress?.({ phase: "coarse", doneMs: durationMs, durationMs });

  verdicts.sort((a, b) => a.timeMs - b.timeMs);
  return { media, segments, verdicts };
}
