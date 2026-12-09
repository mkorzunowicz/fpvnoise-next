import { describe, expect, it } from "vitest";
import type { FrameFeatures } from "./index.js";
import { heuristicVerdict } from "./index.js";

/**
 * Worked examples: feature values measured on real DVR frames that were looked at by eye
 * (ORQA0023.MP4, PICT0125.mp4), plus two synthetic edge cases.
 */
const features = (f: Partial<FrameFeatures>): FrameFeatures => ({
  lumaMean: 100,
  lumaStd: 40,
  lumaEntropy: 7,
  laplacianRatio: 0.06,
  temporalCorrelation: 0.9,
  ...f,
});

describe("heuristicVerdict (pre-labelling only, not the shipped detector)", () => {
  it("bright static is noise (ORQA0023 at 40 s)", () => {
    const v = heuristicVerdict(features({ temporalCorrelation: 0.013, laplacianRatio: 1.68, lumaStd: 56.1 }));

    expect(v.label).toBe("noise");
    expect(v.pNoise).toBeGreaterThan(0.9);
  });

  it("dark static is cut too (ORQA0023 at 50 s: nearly black, faint noise bands)", () => {
    const v = heuristicVerdict(features({ temporalCorrelation: 0.296, laplacianRatio: 1.09, lumaStd: 4.1, lumaMean: 3 }));

    expect(["noise", "blank"]).toContain(v.label);
  });

  it("a flat grey screen that does not change is blank", () => {
    expect(heuristicVerdict(features({ lumaStd: 0, laplacianRatio: 0, temporalCorrelation: 1 })).label).toBe("blank");
  });

  it("the grey CRASH FLIP screen is footage, not blank (ORQA0023 at 130 s)", () => {
    const v = heuristicVerdict(features({ temporalCorrelation: 0.872, laplacianRatio: 0.55, lumaStd: 8.9, lumaEntropy: 4.89 }));

    expect(v.label).toBe("clean");
  });

  it("DS-10: fast motion with little detail stays footage (PICT0125 at 110 s)", () => {
    const v = heuristicVerdict(features({ temporalCorrelation: 0.39, laplacianRatio: 0.05 }));

    expect(v.label).toBe("clean");
  });

  it("the last frame of a video (no next frame) is judged on detail alone", () => {
    expect(heuristicVerdict(features({ temporalCorrelation: null, laplacianRatio: 8.4 })).label).toBe("noise");
    expect(heuristicVerdict(features({ temporalCorrelation: null, laplacianRatio: 0.1 })).label).toBe("clean");
  });

  it("reports itself as stage 1", () => {
    expect(heuristicVerdict(features({})).stage).toBe("features");
  });
});
