import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { FrameFeatures } from "./index.js";
import { parseStage1Bundle, stage1OnlyVerdict, stage1Verdict } from "./index.js";

/** Written by tools/training (`python -m fpvtrain golden-stage1`); fpvtrain's tests check the same file. */
const golden = JSON.parse(readFileSync(new URL("./fixtures/stage1-golden.json", import.meta.url), "utf8")) as {
  bundle: unknown;
  cases: { name: string; features: FrameFeatures; label: string; pNoise: number | null }[];
};
const bundle = parseStage1Bundle(golden.bundle);

describe("stage 1 bundle (CLS-05, CLS-06)", () => {
  it.each(golden.cases)("CLS-12: gives the same verdict as training for $name", (c) => {
    const result = stage1Verdict(bundle, c.features);

    if (c.label === "unsure") {
      expect(result.kind).toBe("unsure");
      if (result.kind === "unsure" && c.pNoise !== null) expect(result.pNoise).toBeCloseTo(c.pNoise, 9);
    } else {
      expect(result).toEqual({
        kind: "decided",
        verdict: { label: c.label, pNoise: expect.closeTo(c.pNoise ?? Number.NaN, 9), stage: "features" },
      });
    }
  });

  it("sends a frame without a next frame to stage 2", () => {
    const alone = golden.cases.find((c) => c.features.temporalCorrelation === null);
    expect(alone && stage1Verdict(bundle, alone.features)).toEqual({ kind: "unsure", pNoise: null });
  });

  it("CLS-14: with stage 1 only, a frame it is unsure of is kept", () => {
    const unsure = golden.cases.filter((c) => c.label === "unsure");
    expect(unsure.length).toBeGreaterThan(0);
    for (const c of unsure) expect(stage1OnlyVerdict(bundle, c.features).label).toBe("clean");
  });

  it("refuses a bundle that is not a stage 1 logistic regression, naming the field", () => {
    const valid = golden.bundle as Record<string, unknown>;
    expect(() => parseStage1Bundle({ ...valid, kind: "onnx" })).toThrow(/kind/);
    expect(() => parseStage1Bundle({ ...valid, highThreshold: "0.9" })).toThrow(/highThreshold/);
    expect(() => parseStage1Bundle({ ...valid, features: [{ name: "lumaMean" }] })).toThrow(/features/);
    expect(() => parseStage1Bundle(null)).toThrow();
  });

  it("refuses a bundle whose features the core does not compute", () => {
    const valid = golden.bundle as { features: Record<string, unknown>[] };
    const renamed = valid.features.map((f, i) => (i === 0 ? { ...f, name: "hfEnergy" } : f));
    expect(() => parseStage1Bundle({ ...valid, features: renamed })).toThrow(/hfEnergy/);
  });
});
