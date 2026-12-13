import { describe, expect, it } from "vitest";
import { STRIP_LEGEND, stripMark, verdictAt } from "./strip.js";

describe("TL-08 sample strip", () => {
  it("marks a kept frame that nearly got cut, with what decided it", () => {
    expect(stripMark({ timeMs: 155_000, label: "breakup", pNoise: 0.68, stage: "cnn" })).toEqual({
      kind: "breakup",
      nearlyCut: true,
      text: "2:35.0 · breakup, kept · p(noise) 0.68 · decided by the network",
    });
  });

  it("leaves sure verdicts unmarked: clean, breakup and cut frames alike", () => {
    expect(stripMark({ timeMs: 150_000, label: "clean", pNoise: 0.02, stage: "features" })).toEqual({
      kind: "clean",
      nearlyCut: false,
      text: "2:30.0 · clean, kept · p(noise) 0.02 · decided by stage 1 (frame measurements)",
    });
    expect(stripMark({ timeMs: 61_500, label: "breakup", pNoise: 0.2, stage: "cnn" }).nearlyCut).toBe(false);
    expect(stripMark({ timeMs: 152_000, label: "noise", pNoise: 0.89, stage: "features" })).toMatchObject({ kind: "cut", nearlyCut: false });
    expect(stripMark({ timeMs: 3_000, label: "blank", pNoise: 0.4, stage: "features" })).toMatchObject({
      kind: "cut",
      text: "0:03.0 · blank, cut · p(noise) 0.40 · decided by stage 1 (frame measurements)",
    });
  });

  it("finds the mark under a time: the last verdict at or before it", () => {
    const verdicts = [
      { timeMs: 0, label: "clean", pNoise: 0, stage: "features" },
      { timeMs: 5_000, label: "breakup", pNoise: 0.68, stage: "cnn" },
      { timeMs: 10_000, label: "noise", pNoise: 0.9, stage: "features" },
    ] as const;

    expect(verdictAt(verdicts, 7_000)?.timeMs).toBe(5_000);
    expect(verdictAt(verdicts, 10_000)?.timeMs).toBe(10_000);
    expect(verdictAt(verdicts, 60_000)?.timeMs).toBe(10_000);
    expect(verdictAt([], 1_000)).toBeUndefined();
  });

  it("prefers a nearly-cut mark within the slack: its outline is wider than the mark", () => {
    const verdicts = [
      { timeMs: 0, label: "clean", pNoise: 0, stage: "features" },
      { timeMs: 5_000, label: "breakup", pNoise: 0.68, stage: "cnn" },
      { timeMs: 5_040, label: "noise", pNoise: 0.9, stage: "features" },
      { timeMs: 9_000, label: "noise", pNoise: 0.9, stage: "features" },
    ] as const;

    expect(verdictAt(verdicts, 5_100, 100)?.timeMs).toBe(5_000);
    expect(verdictAt(verdicts, 4_950, 100)?.timeMs).toBe(5_000);
    expect(verdictAt(verdicts, 5_300, 100)?.timeMs).toBe(5_040);
    expect(verdictAt(verdicts, 5_100)?.timeMs).toBe(5_040);
  });

  it("has one legend entry per look a mark can take", () => {
    expect(STRIP_LEGEND.map((e) => e.look)).toEqual(["clean", "breakup", "cut", "nearlyCut"]);
  });
});
