/**
 * Stage 1 proper: the logistic regression trained in tools/training and shipped as stage1.json
 * (docs/specs/03-classifier.md, CLS-05, CLS-06). Plain arithmetic, no ML runtime.
 * fpvtrain's `stage1.verdict` is the same computation; the golden fixture keeps the two equal (CLS-12).
 */
import type { FrameVerdict } from "../model.js";
import type { FrameFeatures } from "./features.js";

type FeatureName = keyof FrameFeatures;
/** Every feature the core computes; a Record, so a new FrameFeatures field cannot be left out. */
const COMPUTED: Record<FeatureName, true> = {
  lumaMean: true,
  lumaStd: true,
  lumaEntropy: true,
  laplacianRatio: true,
  temporalCorrelation: true,
};
const FEATURE_NAMES = Object.keys(COMPUTED) as readonly FeatureName[];

export interface Stage1Feature {
  name: FeatureName;
  transform: "identity" | "log";
  /** Standardisation: (transformed - mean) / scale. */
  mean: number;
  scale: number;
  weight: number;
}

export interface Stage1Bundle {
  /** Part of detectorVersion (CLS-11). */
  version: string;
  features: Stage1Feature[];
  /** Added before a log transform, so a flat frame's zero has a logarithm. */
  logEpsilon: number;
  intercept: number;
  /** pNoise below this is clean. */
  lowThreshold: number;
  /** pNoise above this is cut: blank if lumaStd < blankLumaStd, otherwise noise. */
  highThreshold: number;
  blankLumaStd: number;
}

/** Decided by stage 1, or left to stage 2. pNoise is null when a feature is missing (no next frame). */
export type Stage1Result = { kind: "decided"; verdict: FrameVerdict } | { kind: "unsure"; pNoise: number | null };

export function stage1Verdict(bundle: Stage1Bundle, features: FrameFeatures): Stage1Result {
  let z = bundle.intercept;
  for (const f of bundle.features) {
    const raw = features[f.name];
    if (raw === null) return { kind: "unsure", pNoise: null };
    const x = f.transform === "log" ? Math.log(raw + bundle.logEpsilon) : raw;
    z += (f.weight * (x - f.mean)) / f.scale;
  }
  const pNoise = 1 / (1 + Math.exp(-z));
  if (pNoise > bundle.highThreshold) {
    const label = features.lumaStd < bundle.blankLumaStd ? "blank" : "noise";
    return { kind: "decided", verdict: { label, pNoise, stage: "features" } };
  }
  if (pNoise < bundle.lowThreshold) return { kind: "decided", verdict: { label: "clean", pNoise, stage: "features" } };
  return { kind: "unsure", pNoise };
}

/** CLS-14: with no stage 2 available, a frame stage 1 is unsure of is kept. */
export function stage1OnlyVerdict(bundle: Stage1Bundle, features: FrameFeatures): FrameVerdict {
  const result = stage1Verdict(bundle, features);
  return result.kind === "decided" ? result.verdict : { label: "clean", pNoise: result.pNoise ?? 0, stage: "features" };
}

function invalid(field: string, why: string): Error {
  return new TypeError(`invalid stage 1 bundle: ${field} ${why}`);
}

function num(o: Record<string, unknown>, field: string, where = field): number {
  const v = o[field];
  if (typeof v !== "number" || !Number.isFinite(v)) throw invalid(where, "must be a finite number");
  return v;
}

function parseFeature(value: unknown, i: number): Stage1Feature {
  const where = `features[${i}]`;
  if (typeof value !== "object" || value === null) throw invalid(where, "must be an object");
  const o = value as Record<string, unknown>;
  const name = o["name"];
  if (typeof name !== "string" || !(FEATURE_NAMES as readonly string[]).includes(name)) {
    throw invalid(`${where}.name`, `is ${JSON.stringify(name)}, which the core does not compute`);
  }
  const transform = o["transform"];
  if (transform !== "identity" && transform !== "log") throw invalid(`${where}.transform`, "must be identity or log");
  const scale = num(o, "scale", `${where}.scale`);
  if (scale <= 0) throw invalid(`${where}.scale`, "must be positive");
  return { name: name as FeatureName, transform, mean: num(o, "mean", `${where}.mean`), scale, weight: num(o, "weight", `${where}.weight`) };
}

/** Checks stage1.json as written by tools/training; throws a TypeError naming the bad field. */
export function parseStage1Bundle(json: unknown): Stage1Bundle {
  if (typeof json !== "object" || json === null) throw invalid("bundle", "must be an object");
  const o = json as Record<string, unknown>;
  if (o["kind"] !== "logistic-regression") throw invalid("kind", `is ${JSON.stringify(o["kind"])}, expected "logistic-regression"`);
  const version = o["version"];
  if (typeof version !== "string" || version === "") throw invalid("version", "must be a non-empty string");
  const features = o["features"];
  if (!Array.isArray(features) || features.length === 0) throw invalid("features", "must be a non-empty array");
  const bundle: Stage1Bundle = {
    version,
    features: features.map(parseFeature),
    logEpsilon: num(o, "logEpsilon"),
    intercept: num(o, "intercept"),
    lowThreshold: num(o, "lowThreshold"),
    highThreshold: num(o, "highThreshold"),
    blankLumaStd: num(o, "blankLumaStd"),
  };
  if (bundle.lowThreshold > bundle.highThreshold) throw invalid("lowThreshold", "must not exceed highThreshold");
  return bundle;
}
