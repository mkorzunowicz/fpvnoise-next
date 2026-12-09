import type { FrameLabel } from "@fpvnoise/core";
import { describe, expect, it } from "vitest";
import { assignSplits, pickSamples, rangesFromVerdicts, sourceOf, type PairVerdict } from "./plan.js";

describe("sourceOf", () => {
  it("recognises the DVR naming patterns in the archive", () => {
    expect(sourceOf("ORQA0023.MP4")).toBe("orqa");
    expect(sourceOf("PICT0125.mp4")).toBe("pict-mp4");
    expect(sourceOf("PICT0044.AVI")).toBe("pict-avi");
    expect(sourceOf("18-08-05 11_11_52.mp4")).toBe("dvr-dated");
  });

  it("skips phone clips, onboard HD cameras and edited exports", () => {
    expect(sourceOf("20180805_122126000_iOS.MOV")).toBeNull();
    expect(sourceOf("CADDX000001.MP4")).toBeNull();
    expect(sourceOf("GX010123.MP4")).toBeNull();
    expect(sourceOf("dom stab.mp4")).toBeNull();
  });
});

const verdict = (timeMs: number, label: FrameLabel, pNoise = label === "clean" ? 0 : 1): PairVerdict => ({
  timeMs,
  label,
  pNoise,
});

describe("rangesFromVerdicts", () => {
  it("turns runs of verdicts into ranges, with boundaries halfway between samples", () => {
    const verdicts = [
      verdict(0, "clean"),
      verdict(500, "clean"),
      verdict(1_000, "noise"),
      verdict(1_500, "noise"),
      verdict(2_000, "clean"),
    ];

    expect(rangesFromVerdicts(verdicts, 2_300)).toEqual([
      { startMs: 0, endMs: 750, label: "clean" },
      { startMs: 750, endMs: 1_750, label: "noise" },
      { startMs: 1_750, endMs: 2_300, label: "clean" },
    ]);
  });
});

describe("pickSamples", () => {
  it("takes every short noise run, and clean frames away from boundaries", () => {
    const verdicts = [
      ...Array.from({ length: 40 }, (_, i) => verdict(i * 500, "clean")),
      verdict(20_000, "noise"),
      ...Array.from({ length: 40 }, (_, i) => verdict(20_500 + i * 500, "clean")),
    ];

    const picked = pickSamples(verdicts, { cleanPerVideo: 6, maxPerRun: 3, unsurePerVideo: 0, marginMs: 1_000 });

    expect(picked.filter((p) => p.reason === "noise").map((p) => p.timeMs)).toEqual([20_000]);
    const clean = picked.filter((p) => p.reason === "clean");
    expect(clean).toHaveLength(6);
    expect(clean.every((p) => Math.abs(p.timeMs - 20_000) > 1_000)).toBe(true);
  });

  it("spreads samples across a long noise run, up to the cap", () => {
    const verdicts = Array.from({ length: 20 }, (_, i) => verdict(i * 500, "noise"));

    const picked = pickSamples(verdicts, { cleanPerVideo: 0, maxPerRun: 3, unsurePerVideo: 0, marginMs: 0 });

    expect(picked.map((p) => p.timeMs)).toEqual([0, 4_500, 9_500]);
  });

  it("caps the noise and blank samples of one video, spread across its runs", () => {
    const verdicts = Array.from({ length: 30 }, (_, i) => [verdict(i * 2_000, "noise"), verdict(i * 2_000 + 1_000, "clean")]).flat();

    const picked = pickSamples(verdicts, { cleanPerVideo: 0, maxPerRun: 3, maxRunSamplesPerVideo: 4, unsurePerVideo: 0, marginMs: 0 });

    expect(picked.map((p) => p.timeMs)).toEqual([0, 18_000, 38_000, 58_000]);
  });

  it("adds the clean verdicts it was least sure of, for review", () => {
    const verdicts = [verdict(0, "clean", 0), verdict(500, "clean", 0.35), verdict(1_000, "clean", 0.2), verdict(1_500, "clean", 0)];

    const picked = pickSamples(verdicts, { cleanPerVideo: 0, maxPerRun: 3, unsurePerVideo: 1, marginMs: 0 });

    expect(picked).toEqual([{ timeMs: 500, label: "clean", reason: "unsure" }]);
  });
});

describe("assignSplits", () => {
  it("DS-04: splits by video, with a test and a val video from every source", () => {
    const videos = [
      ...["a", "b", "c", "d"].map((n) => ({ path: `orqa/${n}.MP4`, source: "orqa" })),
      ...["e", "f", "g"].map((n) => ({ path: `pict/${n}.mp4`, source: "pict-mp4" })),
    ];

    const splits = assignSplits(videos);

    for (const source of ["orqa", "pict-mp4"]) {
      const ofSource = videos.filter((v) => v.source === source).map((v) => splits.get(v.path));
      expect(ofSource.filter((s) => s === "test")).toHaveLength(1);
      expect(ofSource.filter((s) => s === "val")).toHaveLength(1);
    }
    expect(assignSplits(videos)).toEqual(splits);
  });

  it("DS-04: keeps the splits chosen before, so adding videos never moves one between splits", () => {
    const first = ["a", "b", "c"].map((n) => ({ path: `orqa/${n}.MP4`, source: "orqa" }));
    const previous = new Map([
      ["orqa/a.MP4", "train"],
      ["orqa/b.MP4", "test"],
      ["orqa/c.MP4", "test"],
    ] as const);
    const more = [...first, ...["d", "e"].map((n) => ({ path: `orqa/${n}.MP4`, source: "orqa" }))];

    const splits = assignSplits(more, previous);

    for (const [path, split] of previous) expect(splits.get(path)).toBe(split);
    // the source still lacked a val video, so one new video fills it; the other trains
    expect(["d", "e"].map((n) => splits.get(`orqa/${n}.MP4`)).sort()).toEqual(["train", "val"]);
  });
});
