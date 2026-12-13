import { describe, expect, it } from "vitest";
import type { Timeline } from "../model.js";
import { addSegment, deleteSegment, mergeWithNext, moveEnd, moveStart, setSkipped, splitSegment } from "./index.js";

/** 25 fps: one frame is 40 ms. */
const FRAME_MS = 40;

function detected(...ranges: Array<[number, number]>): Timeline {
  return {
    durationMs: 60_000,
    edited: false,
    segments: ranges.map(([startMs, endMs]) => ({ startMs, endMs, origin: "detected" })),
  };
}

describe("moveEnd", () => {
  it("TL-01: stops at the start of the next segment", () => {
    const t = detected([0, 10_000], [20_000, 30_000]);

    const moved = moveEnd(t, 0, 25_000, FRAME_MS);

    expect(moved.segments[0]).toEqual({ startMs: 0, endMs: 20_000, origin: "manual" });
    expect(moved.segments[1]).toEqual({ startMs: 20_000, endMs: 30_000, origin: "detected" });
  });

  it("snaps to the nearest frame start", () => {
    const t = detected([0, 10_000]);

    expect(moveEnd(t, 0, 12_013, FRAME_MS).segments[0]?.endMs).toBe(12_000);
    expect(moveEnd(t, 0, 12_021, FRAME_MS).segments[0]?.endMs).toBe(12_040);
  });

  it("snaps to whole milliseconds on a fractional frame grid (29.97 fps)", () => {
    const t = detected([0, 10_000]);
    const ntscFrameMs = 1000 / 29.97; // 33.3667 ms

    // frame 300 starts at 10_010.01 ms
    expect(moveEnd(t, 0, 10_012, ntscFrameMs).segments[0]?.endMs).toBe(10_010);
  });

  it("TL-02: keeps at least one frame", () => {
    const t = detected([5_000, 10_000]);

    expect(moveEnd(t, 0, 1_000, FRAME_MS).segments[0]?.endMs).toBe(5_040);
  });

  it("TL-03: marks the timeline edited and leaves the input untouched", () => {
    const t = detected([0, 10_000]);

    const moved = moveEnd(t, 0, 12_000, FRAME_MS);

    expect(moved.edited).toBe(true);
    expect(moved.segments[0]?.endMs).toBe(12_000);
    expect(t.segments[0]).toEqual({ startMs: 0, endMs: 10_000, origin: "detected" });
    expect(t.edited).toBe(false);
  });
});

describe("moveStart", () => {
  it("TL-01: stops at the end of the previous segment, and at the video start", () => {
    const t = detected([0, 10_000], [20_000, 30_000]);

    expect(moveStart(t, 1, 4_000, FRAME_MS).segments[1]?.startMs).toBe(10_000);
    expect(moveStart(t, 0, -500, FRAME_MS).segments[0]?.startMs).toBe(0);
  });

  it("TL-02: keeps at least one frame, snapped to the frame grid", () => {
    const t = detected([20_000, 30_000]);

    expect(moveStart(t, 0, 31_000, FRAME_MS).segments[0]).toEqual({ startMs: 29_960, endMs: 30_000, origin: "manual" });
    expect(moveStart(t, 0, 22_013, FRAME_MS).segments[0]?.startMs).toBe(22_000);
  });
});

describe("addSegment", () => {
  it("TL-06: adds a 10 s manual segment to an unscanned (empty) timeline", () => {
    const empty: Timeline = { durationMs: 60_000, edited: false, segments: [] };

    const added = addSegment(empty, 5_013, FRAME_MS);

    expect(added?.segments).toEqual([{ startMs: 5_000, endMs: 15_000, origin: "manual" }]);
    expect(added?.edited).toBe(true);
  });

  it("keeps segments sorted and stops at the next segment", () => {
    const t = detected([0, 10_000], [20_000, 30_000]);

    const added = addSegment(t, 15_000, FRAME_MS);

    expect(added?.segments.map((s) => [s.startMs, s.endMs])).toEqual([
      [0, 10_000],
      [15_000, 20_000],
      [20_000, 30_000],
    ]);
  });

  it("stops at the end of the video", () => {
    const t = detected();

    expect(addSegment(t, 55_000, FRAME_MS)?.segments[0]?.endMs).toBe(60_000);
  });

  it("is refused inside a segment, or with less than one frame free", () => {
    const t = detected([0, 10_000], [10_020, 30_000]);

    expect(addSegment(t, 5_000, FRAME_MS)).toBeNull();
    expect(addSegment(t, 10_000, FRAME_MS)).toBeNull();
    expect(addSegment(t, 60_000, FRAME_MS)).toBeNull();
  });
});

describe("setSkipped (OUT-18)", () => {
  it("marks a segment left out of saving and back, without marking the timeline edited", () => {
    const t = detected([0, 10_000], [20_000, 30_000]);
    const skipped = setSkipped(t, 1, true);
    expect(skipped.segments[1]).toEqual({ startMs: 20_000, endMs: 30_000, origin: "detected", skip: true });
    expect(skipped.edited).toBe(false);
    expect(setSkipped(skipped, 1, false).segments[1]).toEqual({ startMs: 20_000, endMs: 30_000, origin: "detected" });
    expect(() => setSkipped(t, 5, true)).toThrow(RangeError);
  });

  it("a moved edge keeps the choice", () => {
    const t = setSkipped(detected([0, 10_000], [20_000, 30_000]), 1, true);
    expect(moveEnd(t, 1, 32_000, FRAME_MS).segments[1]?.skip).toBe(true);
  });
});

describe("deleteSegment", () => {
  it("removes the segment and marks the timeline edited", () => {
    const t = detected([0, 10_000], [20_000, 30_000]);

    const deleted = deleteSegment(t, 0);

    expect(deleted.segments).toEqual([{ startMs: 20_000, endMs: 30_000, origin: "detected" }]);
    expect(deleted.edited).toBe(true);
  });
});

describe("splitSegment", () => {
  it("cuts a segment in two at the nearest frame", () => {
    const t = detected([0, 10_000]);

    expect(splitSegment(t, 0, 4_013, FRAME_MS)?.segments).toEqual([
      { startMs: 0, endMs: 4_000, origin: "manual" },
      { startMs: 4_000, endMs: 10_000, origin: "manual" },
    ]);
  });

  it("is refused unless both halves keep at least one frame", () => {
    const t = detected([0, 10_000]);

    expect(splitSegment(t, 0, 0, FRAME_MS)).toBeNull();
    expect(splitSegment(t, 0, 9_990, FRAME_MS)).toBeNull();
    expect(splitSegment(t, 0, 12_000, FRAME_MS)).toBeNull();
  });
});

describe("mergeWithNext", () => {
  it("joins a segment with the next one, covering the gap", () => {
    const t = detected([0, 10_000], [20_000, 30_000], [40_000, 50_000]);

    expect(mergeWithNext(t, 0)?.segments).toEqual([
      { startMs: 0, endMs: 30_000, origin: "manual" },
      { startMs: 40_000, endMs: 50_000, origin: "detected" },
    ]);
  });

  it("is refused for the last segment", () => {
    expect(mergeWithNext(detected([0, 10_000]), 0)).toBeNull();
  });
});
