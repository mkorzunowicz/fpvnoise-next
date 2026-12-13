import type { Timeline } from "@fpvnoise/core";
import { describe, expect, it } from "vitest";
import { hitTest, msToPx, pxToMs } from "./index.js";

const scale = { durationMs: 312_000, widthPx: 1_000 };
const timeline: Timeline = {
  durationMs: 312_000,
  segments: [{ startMs: 18_040, endMs: 222_200, origin: "detected" }, { startMs: 236_480, endMs: 301_120, origin: "detected" }],
  edited: false,
};

describe("timeline geometry", () => {
  it("APP-03: turns a pointer into a time on the frame grid, inside the video", () => {
    expect(pxToMs(msToPx(18_040, scale), scale, 40)).toBe(18_040);
    expect(pxToMs(500, scale, 40) % 40).toBe(0);
    expect(pxToMs(-20, scale, 40)).toBe(0);
    expect(pxToMs(1_200, scale, 40)).toBe(312_000);
  });

  it("finds the nearest segment edge within reach, else the segment body, else nothing", () => {
    expect(hitTest(timeline, msToPx(222_200, scale) + 3, scale)).toEqual({ kind: "end", index: 0 });
    expect(hitTest(timeline, msToPx(236_480, scale) - 2, scale)).toEqual({ kind: "start", index: 1 });
    expect(hitTest(timeline, 400, scale)).toEqual({ kind: "segment", index: 0 });
    expect(hitTest(timeline, 20, scale)).toEqual({ kind: "none" });
  });
});
