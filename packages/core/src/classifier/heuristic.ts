/**
 * Hand-set thresholds over the stage 1 features, used to PRE-LABEL the dataset (docs/specs/09-dataset.md,
 * "Bootstrapping"). It is not the shipped detector: stage 1 proper is a model fitted on reviewed
 * labels (CLS-05). Thresholds come from real DVR frames checked by eye; see heuristic.test.ts.
 */
import type { FrameVerdict } from "../model.js";
import type { FrameFeatures } from "./features.js";

/** Recorded with every pre-label, so labels from different heuristic versions are never mixed up. */
export const HEURISTIC_VERSION = "heuristic-0";

/** Below this, neighbouring frames are unrelated: static, or very fast motion. */
const UNRELATED = 0.4;
/** Above this, there is pixel-level detail: real static after H.264 scores 1-2, footage under 0.6. */
const GRAINY = 0.4;
/** Without a next frame only detail is left, so ask for much more of it. */
const GRAINY_ALONE = 3;
/** A blank screen: almost no spread in brightness, and nothing changing. */
const FLAT_STD = 6;
const UNCHANGING = 0.95;

export function heuristicVerdict(f: FrameFeatures): FrameVerdict {
  const corr = f.temporalCorrelation;
  const detail = Math.min(1, f.laplacianRatio / (2 * GRAINY));

  if (corr === null) {
    const noise = f.laplacianRatio > GRAINY_ALONE;
    return { label: noise ? "noise" : "clean", pNoise: noise ? 0.9 : 0.1, stage: "features" };
  }

  const unrelated = Math.max(0, Math.min(1, 1 - corr));
  if (corr < UNRELATED && f.laplacianRatio > GRAINY) {
    return { label: "noise", pNoise: Math.max(0.6, unrelated * detail), stage: "features" };
  }
  if (f.lumaStd < FLAT_STD && corr > UNCHANGING) {
    return { label: "blank", pNoise: 0.9, stage: "features" };
  }
  return { label: "clean", pNoise: Math.min(0.4, unrelated * detail), stage: "features" };
}
