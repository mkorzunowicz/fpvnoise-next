/**
 * The detector: stage 1 decides what it is sure of, stage 2 (the CNN) decides the rest
 * (ADR 0005, CLS-06, CLS-07). Without stage 2 the unsure frames are kept (CLS-14).
 * Returns the `classify` function the scanner takes.
 */
import type { FrameLabel, FrameVerdict } from "../model.js";
import type { CancelSignal, CnnRunner, RgbFrame } from "../ports.js";
import { cropTensor } from "./crops.js";
import { frameFeatures } from "./features.js";
import { stage1Verdict, type Stage1Bundle } from "./stage1.js";

/** Output order of the stage 2 model (CLS-07). */
export const STAGE2_CLASSES: readonly FrameLabel[] = ["clean", "breakup", "noise", "blank"];

export interface DetectorOptions {
  stage1: Stage1Bundle;
  /** The loaded CNN and the p(noise) + p(blank) above which it cuts (stage2.json, DS-10). */
  stage2?: { runner: CnnRunner; cutThreshold: number };
}

export type Classify = (frames: RgbFrame[], signal?: CancelSignal) => Promise<FrameVerdict>;

function decide(probs: Float32Array, cutThreshold: number): FrameVerdict {
  const p = (label: FrameLabel): number => probs[STAGE2_CLASSES.indexOf(label)] ?? 0;
  const pCut = p("noise") + p("blank");
  const [a, b]: [FrameLabel, FrameLabel] = pCut > cutThreshold ? ["noise", "blank"] : ["clean", "breakup"];
  return { label: p(b) > p(a) ? b : a, pNoise: pCut, stage: "cnn" };
}

export function createDetector(options: DetectorOptions): Classify {
  const { stage1, stage2 } = options;
  return async (frames, signal) => {
    const [frame, next] = frames;
    if (!frame) throw new RangeError("classify needs at least one frame");
    const first = stage1Verdict(stage1, frameFeatures(frame, next));
    if (first.kind === "decided") return first.verdict;
    if (!stage2) return { label: "clean", pNoise: first.pNoise ?? 0, stage: "features" };

    const out = await stage2.runner.run(cropTensor(frame), signal);
    // average the softmax of the three crops
    const mean = new Float32Array(STAGE2_CLASSES.length);
    const crops = out.dims[0] ?? 0;
    for (let k = 0; k < crops; k++)
      for (let c = 0; c < mean.length; c++) mean[c] = (mean[c] ?? 0) + (out.data[k * mean.length + c] ?? 0) / crops;
    return decide(mean, stage2.cutThreshold);
  };
}
