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

    it("refuses another format or a later version, saying which", () => {
      expect(() => parseLibraryFile({ ...valid, format: "m3u8" })).toThrow(/format/);
      expect(() => parseLibraryFile({ ...valid, version: 2 })).toThrow(/version 2/);
      expect(() => parseLibraryFile({ ...valid, entries: [{ path: 3 }] })).toThrow(/entries\[0\]\.path/);
    });
  });
});
