import { describe, expect, it } from "vitest";
import type { LibraryEntry, MediaInfo, Segment } from "../model.js";
import { checkNamePattern, planOutput } from "./index.js";

const media = (durationMs: number, over: Partial<MediaInfo> = {}): MediaInfo => ({
  durationMs, frameDurationMs: 40, width: 1280, height: 960, fps: 25, codec: "h264", container: "mp4", ...over,
});
const seg = (startMs: number, endMs: number): Segment => ({ startMs, endMs, origin: "detected" });
const entry = (path: string, durationMs: number, segments: Segment[] | null, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
  path, sizeBytes: 1, modifiedAt: "2026-12-10T00:00:00Z", media: media(durationMs),
  ...(segments ? { timeline: { durationMs, segments, edited: false } } : {}),
  ...extra,
});

describe("planOutput (OUT-01)", () => {
  it("OUT-04: one file per segment, named after the video and numbered from 1, in split/ next to it", () => {
    const plan = planOutput([entry("D:/dvr/ORQA0237.MP4", 312_000, [seg(18_040, 222_200), seg(236_480, 301_120)])]);
    expect(plan).toEqual({
      ok: true,
      files: [
        { path: "D:/dvr/split/ORQA0237_1.MP4", parts: [{ source: "D:/dvr/ORQA0237.MP4", startMs: 18_040, endMs: 222_200 }] },
        { path: "D:/dvr/split/ORQA0237_2.MP4", parts: [{ source: "D:/dvr/ORQA0237.MP4", startMs: 236_480, endMs: 301_120 }] },
      ],
    });
  });

  it("writes nothing for a video with no segments, and skips videos not scanned", () => {
    expect(planOutput([entry("a.mp4", 10_000, []), entry("b.mp4", 10_000, null)])).toEqual({ ok: true, files: [] });
  });

  it("OUT-03: puts files in the chosen output folder", () => {
    const plan = planOutput([entry("C:\\dvr\\PICT0508.mp4", 60_000, [seg(0, 50_000)])], { outputDir: "E:/flights" });
    expect(plan.ok && plan.files.map((f) => f.path)).toEqual(["E:/flights/PICT0508_1.mp4"]);
  });

  it("LNK-07: joins a chain of two, named after the video where the flight starts", () => {
    const plan = planOutput([
      entry("d/A.mp4", 100_000, [seg(5_000, 40_000), seg(60_000, 100_000)], { next: "d/B.mp4" }),
      entry("d/B.mp4", 100_000, [seg(0, 30_000), seg(50_000, 90_000)]),
    ]);
    expect(plan.ok && plan.files).toEqual([
      { path: "d/split/A_1.mp4", parts: [{ source: "d/A.mp4", startMs: 5_000, endMs: 40_000 }] },
      { path: "d/split/A_2.mp4", parts: [{ source: "d/A.mp4", startMs: 60_000, endMs: 100_000 }, { source: "d/B.mp4", startMs: 0, endMs: 30_000 }] },
      { path: "d/split/B_1.mp4", parts: [{ source: "d/B.mp4", startMs: 50_000, endMs: 90_000 }] },
    ]);
  });

  it("LNK-08: a video that is one segment passes the flight through, over chains of 3 and 4", () => {
    const plan = planOutput([
      entry("d/A.mp4", 100_000, [seg(10_000, 100_000)], { next: "d/B.mp4" }),
      entry("d/B.mp4", 100_000, [seg(0, 100_000)], { next: "d/C.mp4" }),
      entry("d/C.mp4", 100_000, [seg(0, 100_000)], { next: "d/D.mp4" }),
      entry("d/D.mp4", 100_000, [seg(0, 20_000)]),
    ]);
    expect(plan.ok && plan.files.map((f) => [f.path, f.parts.map((p) => p.source)])).toEqual([
      ["d/split/A_1.mp4", ["d/A.mp4", "d/B.mp4", "d/C.mp4", "d/D.mp4"]],
    ]);
  });

  it("only plans the flights touching the chosen videos", () => {
    const library = [
      entry("d/A.mp4", 100_000, [seg(0, 40_000), seg(60_000, 100_000)], { next: "d/B.mp4" }),
      entry("d/B.mp4", 100_000, [seg(0, 30_000), seg(50_000, 90_000)]),
    ];
    const plan = planOutput(library, { only: ["d/B.mp4"] });
    expect(plan.ok && plan.files.map((f) => f.path)).toEqual(["d/split/A_2.mp4", "d/split/B_1.mp4"]);
  });

  describe("OUT-02: refuses to plan, naming the reason", () => {
    it("a link to a video that is not in the library", () => {
      expect(planOutput([entry("d/A.mp4", 10_000, [seg(0, 10_000)], { next: "d/B.mp4" })])).toEqual({
        ok: false, reason: "d/A.mp4 links to d/B.mp4, which is not in the library",
      });
    });

    it("a link to a video that is not scanned", () => {
      const plan = planOutput([entry("d/A.mp4", 10_000, [seg(0, 10_000)], { next: "d/B.mp4" }), entry("d/B.mp4", 10_000, null)]);
      expect(plan).toMatchObject({ ok: false, reason: expect.stringMatching(/B\.mp4 is not scanned/) });
    });

    it("a link between videos that cannot be joined by stream copy (LNK-02)", () => {
      const plan = planOutput([
        entry("d/A.mp4", 10_000, [seg(0, 10_000)], { next: "d/B.mp4" }),
        { ...entry("d/B.mp4", 10_000, [seg(0, 10_000)]), media: media(10_000, { height: 480, width: 640 }) },
      ]);
      expect(plan).toMatchObject({ ok: false, reason: expect.stringMatching(/1280x960.*640x480/) });
    });

    it("LNK-07: a cycle", () => {
      const plan = planOutput([
        entry("d/A.mp4", 10_000, [seg(0, 10_000)], { next: "d/B.mp4" }),
        entry("d/B.mp4", 10_000, [seg(0, 10_000)], { next: "d/A.mp4" }),
      ]);
      expect(plan).toMatchObject({ ok: false, reason: expect.stringMatching(/cycle/) });
    });
  });
});

describe("choosing flights (OUT-18)", () => {
  const skip = (startMs: number, endMs: number): Segment => ({ ...seg(startMs, endMs), skip: true });

  it("OUT-18: leaves a skipped flight out and keeps the others' numbers", () => {
    const plan = planOutput([entry("d/A.mp4", 100_000, [seg(0, 10_000), skip(20_000, 30_000), seg(40_000, 50_000)])]);
    expect(plan.ok && plan.files.map((f) => f.path)).toEqual(["d/split/A_1.mp4", "d/split/A_3.mp4"]);
  });

  it("OUT-18: skipping a flight that spans videos leaves out all of it", () => {
    const plan = planOutput([
      entry("d/A.mp4", 100_000, [seg(5_000, 40_000), skip(60_000, 100_000)], { next: "d/B.mp4" }),
      entry("d/B.mp4", 100_000, [seg(0, 30_000), seg(50_000, 90_000)]),
    ]);
    expect(plan.ok && plan.files.map((f) => f.path)).toEqual(["d/split/A_1.mp4", "d/split/B_1.mp4"]);
  });

  it("OUT-18: a UI can ask for skipped flights too, marked, to offer them back", () => {
    const plan = planOutput([entry("d/A.mp4", 100_000, [seg(0, 10_000), skip(20_000, 30_000)])], { includeSkipped: true });
    expect(plan.ok && plan.files).toEqual([
      { path: "d/split/A_1.mp4", parts: [{ source: "d/A.mp4", startMs: 0, endMs: 10_000 }] },
      { path: "d/split/A_2.mp4", parts: [{ source: "d/A.mp4", startMs: 20_000, endMs: 30_000 }], skipped: true },
    ]);
  });
});

describe("output name pattern (OUT-04)", () => {
  const one = [entry("D:/dvr/ORQA0237.MP4", 312_000, [seg(0, 100_000), seg(200_000, 300_000)])];
  const names = (pattern: string): string[] | string => {
    const plan = planOutput(one, { namePattern: pattern });
    return plan.ok ? plan.files.map((f) => f.path) : plan.reason;
  };

  it("OUT-04: fills {name} with the video's name and {n} with the flight number", () => {
    expect(names("{name}_{n}")).toEqual(["D:/dvr/split/ORQA0237_1.MP4", "D:/dvr/split/ORQA0237_2.MP4"]);
    expect(names("flight {n} of {name}")).toEqual(["D:/dvr/split/flight 1 of ORQA0237.MP4", "D:/dvr/split/flight 2 of ORQA0237.MP4"]);
  });

  it("OUT-15: re-encoded files take the extension of their new container", () => {
    const plan = planOutput([entry("D:/dvr/PICT0047.AVI", 20_000, [seg(0, 10_000)])], { extension: ".mp4" });
    expect(plan.ok && plan.files.map((f) => f.path)).toEqual(["D:/dvr/split/PICT0047_1.mp4"]);
  });

  it("OUT-02: refuses a pattern without {n}, which would give two flights one name, and writes nothing", () => {
    expect(names("{name}")).toMatch(/\{n\}/);
  });

  it("refuses path characters, so a pattern cannot write outside the output folder", () => {
    for (const bad of ["../{name}_{n}", "a/{n}", "a\\{n}", "{n}:x", "", "  "]) expect(checkNamePattern(bad)).not.toBeNull();
    expect(checkNamePattern("{name}_{n}")).toBeNull();
  });
});
