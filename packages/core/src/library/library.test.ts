import { describe, expect, it } from "vitest";
import { isVideoPath, naturalCompare, parseLibraryFile, samePath } from "./index.js";

describe("library", () => {
  it("LIB-06: sorts by name the way people count, so ORQA0010 follows ORQA0009", () => {
    const names = ["PICT0010.mp4", "ORQA0010.MP4", "orqa0009.MP4", "PICT9.mp4", "18-07-30 18_01_56.mp4"];
    expect([...names].sort(naturalCompare)).toEqual(["18-07-30 18_01_56.mp4", "orqa0009.MP4", "ORQA0010.MP4", "PICT9.mp4", "PICT0010.mp4"]);
  });

  it("LIB-03: takes video extensions only, in any case", () => {
    expect(["a.MP4", "b.mov", "c.Avi", "d.ts", "e.mkv"].every(isVideoPath)).toBe(true);
    expect(["notes.txt", "a.mp4.part", "thumbs.db", "mp4"].some(isVideoPath)).toBe(false);
  });

  it("LIB-04: compares paths across slash styles, ignoring case where the file system does", () => {
    expect(samePath("D:\\dvr\\ORQA0237.MP4", "d:/dvr/orqa0237.mp4", { caseInsensitive: true })).toBe(true);
    expect(samePath("/dvr/A.mp4", "/dvr/a.mp4", { caseInsensitive: false })).toBe(false);
    expect(samePath("/dvr//x/../A.mp4", "/dvr/A.mp4", { caseInsensitive: false })).toBe(true);
  });

  describe("parseLibraryFile (LIB-12)", () => {
    const valid = {
      format: "fpvnoise-library",
      version: 1,
      entries: [{ path: "D:/dvr/A.MP4", sizeBytes: 10, modifiedAt: "2026-12-10T00:00:00Z", next: "D:/dvr/B.MP4" }],
    };

    it("reads a version 1 library", () => {
      expect(parseLibraryFile(valid).entries[0]?.next).toBe("D:/dvr/B.MP4");
    });

    it("OUT-18: reads a flight left out of saving, and refuses a skip that is not true", () => {
      const withTimeline = (segment: object) => ({
        ...valid,
        entries: [{ path: "D:/dvr/A.MP4", sizeBytes: 10, modifiedAt: "", timeline: { durationMs: 10_000, edited: false, segments: [segment] } }],
      });
      const ok = withTimeline({ startMs: 0, endMs: 5_000, origin: "detected", skip: true });
      expect(parseLibraryFile(ok).entries[0]?.timeline?.segments[0]?.skip).toBe(true);
      expect(() => parseLibraryFile(withTimeline({ startMs: 0, endMs: 5_000, origin: "detected", skip: "yes" }))).toThrow(/skip/);
    });

    it("refuses another format or a later version, saying which", () => {
      expect(() => parseLibraryFile({ ...valid, format: "m3u8" })).toThrow(/format/);
      expect(() => parseLibraryFile({ ...valid, version: 2 })).toThrow(/version 2/);
      expect(() => parseLibraryFile({ ...valid, entries: [{ path: 3 }] })).toThrow(/entries\[0\]\.path/);
    });

    it("DET-04: reads a timeline's raw boundaries, and refuses malformed ones", () => {
      const timeline = { durationMs: 60_000, segments: [{ startMs: 0, endMs: 50_000, origin: "detected" }], edited: false };
      const withRaw = (raw: unknown): unknown => ({ ...valid, entries: [{ ...valid.entries[0], timeline: { ...timeline, raw } }] });
      expect(parseLibraryFile(withRaw([{ startMs: 0, endMs: 49_000 }])).entries[0]?.timeline?.raw).toEqual([{ startMs: 0, endMs: 49_000 }]);
      expect(() => parseLibraryFile(withRaw([{ startMs: "0" }]))).toThrow(/timeline\.raw\[0\]/);
      expect(() => parseLibraryFile(withRaw("all"))).toThrow(/timeline\.raw/);
    });
  });
});
