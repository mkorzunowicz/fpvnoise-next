import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkEncode, checkOutputFile, checkScanRequest, PathGuard } from "./guard.js";

const root = path.resolve("/dvr");
const inRoot = (...p: string[]): string => path.join(root, ...p);

describe("IPC path guard (docs/agents/electron.md: validate as if from the internet)", () => {
  const guard = new PathGuard({ caseInsensitive: process.platform !== "linux" });
  guard.allowRoot(root);
  guard.allowFile(path.resolve("/elsewhere/ORQA0001.MP4"));

  it("allows files inside a folder the user picked, and files from the saved library", () => {
    expect(guard.check(inRoot("sub", "ORQA0237.MP4"))).toBe(inRoot("sub", "ORQA0237.MP4"));
    expect(guard.check(path.resolve("/elsewhere/ORQA0001.MP4"))).toBe(path.resolve("/elsewhere/ORQA0001.MP4"));
  });

  it("refuses paths outside them, however they are spelled", () => {
    for (const hostile of [
      inRoot("..", "Windows", "system32", "config"),
      `${root}-evil${path.sep}a.mp4`,
      path.resolve("/elsewhere/other.mp4"),
      "relative/a.mp4",
      "",
    ]) {
      expect(() => guard.check(hostile), hostile).toThrow(/not allowed|absolute/);
    }
  });

  it("refuses anything that is not a string", () => {
    for (const hostile of [undefined, null, 42, { path: inRoot("a.mp4") }, [inRoot("a.mp4")]]) {
      expect(() => guard.check(hostile)).toThrow(/string/);
    }
  });

  it("checks every source and the target of an output file, and its times", () => {
    const file = { path: inRoot("split", "A_1.mp4"), parts: [{ source: inRoot("A.mp4"), startMs: 0, endMs: 1_000 }] };
    expect(checkOutputFile(file, guard)).toEqual(file);
    expect(() => checkOutputFile({ ...file, path: path.resolve("/tmp/A_1.mp4") }, guard)).toThrow(/not allowed/);
    expect(() => checkOutputFile({ ...file, parts: [{ ...file.parts[0], source: path.resolve("/etc/passwd") }] }, guard)).toThrow(/not allowed/);
    expect(() => checkOutputFile({ ...file, parts: [{ ...file.parts[0], startMs: 5_000 }] }, guard)).toThrow(/times/);
    expect(() => checkOutputFile({ ...file, parts: [] }, guard)).toThrow(/parts/);
    expect(() => checkOutputFile({ ...file, extra: "x", parts: "no" }, guard)).toThrow(/parts/);
  });

  it("accepts only sane scan settings", () => {
    const ok = { stepMs: 5_000, postProcess: { bridgeGapMs: 1_500, minSegmentMs: 3_000, padBeforeMs: 0, padAfterMs: 0 } };
    expect(checkScanRequest(ok)).toEqual(ok);
    expect(() => checkScanRequest({ ...ok, stepMs: 0 })).toThrow(/stepMs/);
    expect(() => checkScanRequest({ ...ok, postProcess: { ...ok.postProcess, padAfterMs: -1 } })).toThrow(/padAfterMs/);
    expect(() => checkScanRequest("5000")).toThrow();
  });

  it("OUT-15: takes only a known codec, a sane bitrate and height; none means stream copy", () => {
    expect(checkEncode(undefined)).toBeUndefined();
    expect(checkEncode({ codec: "av1", videoKbps: 2_500, maxHeight: 720 })).toEqual({ codec: "av1", videoKbps: 2_500, maxHeight: 720 });
    expect(checkEncode({ codec: "h264", videoKbps: 4_000 })).toEqual({ codec: "h264", videoKbps: 4_000 });
    expect(() => checkEncode({ codec: "libx264", videoKbps: 4_000 })).toThrow(/codec/);
    expect(() => checkEncode({ codec: "h264", videoKbps: 0 })).toThrow(/videoKbps/);
    expect(() => checkEncode({ codec: "h264", videoKbps: 4_000, maxHeight: "720; rm -rf" })).toThrow(/maxHeight/);
    expect(() => checkEncode({ codec: "h264", videoKbps: 4_000, maxHeight: 99_999 })).toThrow(/maxHeight/);
    expect(() => checkEncode("h264")).toThrow();
  });
});
