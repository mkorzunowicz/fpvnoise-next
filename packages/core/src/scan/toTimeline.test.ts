import { describe, expect, it } from "vitest";
import { DEFAULT_POST_PROCESS, toTimeline } from "./index.js";

const settings = { bridgeGapMs: 1_500, minSegmentMs: 3_000, padBeforeMs: 0, padAfterMs: 0 };
const ranges = (t: { segments: { startMs: number; endMs: number }[] }) => t.segments.map((s) => [s.startMs, s.endMs]);

describe("toTimeline", () => {
  it("DET-04: bridges short noise before dropping short segments", () => {
    const raw = [
      { startMs: 0, endMs: 10_000 },
      { startMs: 11_000, endMs: 20_000 }, // 1 s dropout inside a flight: bridged
      { startMs: 30_000, endMs: 32_000 }, // 2 s of signal between noise: dropped
      { startMs: 40_000, endMs: 41_000 }, // too short alone, but bridged to the next first: kept
      { startMs: 42_000, endMs: 43_500 },
    ];

    expect(ranges(toTimeline(raw, 60_000, settings))).toEqual([
      [0, 20_000],
      [40_000, 43_500],
    ]);
  });

  it("pads segments, clamped to the video", () => {
    const timeline = toTimeline([{ startMs: 1_000, endMs: 50_000 }], 51_000, { ...settings, padBeforeMs: 2_000, padAfterMs: 2_000 });

    expect(ranges(timeline)).toEqual([[0, 51_000]]);
  });

  it("merges segments whose padding meets", () => {
    const raw = [
      { startMs: 0, endMs: 10_000 },
      { startMs: 13_000, endMs: 20_000 },
      { startMs: 40_000, endMs: 50_000 },
    ];

    const timeline = toTimeline(raw, 60_000, { ...settings, padBeforeMs: 1_000, padAfterMs: 2_000 });

    expect(ranges(timeline)).toEqual([
      [0, 22_000],
      [39_000, 52_000],
    ]);
  });

  it("makes a detected, unedited timeline carrying the scan record", () => {
    const scan = { detectorVersion: "heuristic-0", stepMs: 5_000, finishedAt: "2026-12-09T12:00:00.000Z" };

    const timeline = toTimeline([{ startMs: 0, endMs: 9_000 }], 9_000, DEFAULT_POST_PROCESS, scan);

    expect(timeline).toEqual({ durationMs: 9_000, segments: [{ startMs: 0, endMs: 9_000, origin: "detected" }], scan, edited: false });
  });
});
