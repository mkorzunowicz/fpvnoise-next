import { describe, expect, it } from "vitest";
import type { LibraryEntry, MediaInfo, Timeline } from "../model.js";
import type { RgbFrame } from "../ports.js";
import { decideJoin, frameSimilarity, isSuccessorName, LINK_SIMILARITY, proposeLinks } from "./index.js";

describe("isSuccessorName (LNK-01)", () => {
  it.each([
    ["ORQA0009.MP4", "ORQA0010.MP4"],
    ["ORQA0099.MP4", "ORQA0100.MP4"],
    ["PICT9.AVI", "PICT10.AVI"],
    // the date is the first digit run; v1 compared it and missed the link
    ["2020-06-30_ORQA0009.MP4", "2020-06-30_ORQA0010.MP4"],
    // too long for a 32-bit or even a double-precise number (v1 crashed)
    ["DVR_20200630123456789012.mp4", "DVR_20200630123456789013.mp4"],
  ])("LNK-01: %s is followed by %s", (a, b) => {
    expect(isSuccessorName(a, b)).toBe(true);
  });

  it.each([
    ["ORQA0010.MP4", "ORQA0009.MP4", "backwards"],
    ["ORQA0009.MP4", "ORQA0011.MP4", "a gap"],
    ["ORQA0009.MP4", "ORQA0009.MP4", "the same name"],
    ["ORQA0009.MP4", "PICT0010.MP4", "another prefix"],
    ["ORQA0009.MP4", "ORQA0010.AVI", "another extension"],
    ["2020-06-30_ORQA0009.MP4", "2020-06-31_ORQA0010.MP4", "two runs differ"],
    ["flight.mp4", "flight.mp4", "no digits"],
  ])("LNK-01: %s is not followed by %s (%s)", (a, b) => {
    expect(isSuccessorName(a, b)).toBe(false);
  });
});

const media = (o: Partial<MediaInfo> = {}): MediaInfo => ({
  durationMs: 300_000, frameDurationMs: 20, width: 1280, height: 960, fps: 50, codec: "h264", container: "mp4", ...o,
});

const timeline = (durationMs: number, kept: [number, number][]): Timeline => ({
  durationMs,
  segments: kept.map(([startMs, endMs]) => ({ startMs, endMs, origin: "detected" })),
  edited: false,
});

/** A flight ending at the end of A and going on from the start of B, both scanned. */
const A: LibraryEntry = { path: "D:/dvr/ORQA0009.MP4", sizeBytes: 1, modifiedAt: "", media: media(), timeline: timeline(300_000, [[20_000, 300_000]]) };
const B: LibraryEntry = { path: "D:/dvr/ORQA0010.MP4", sizeBytes: 1, modifiedAt: "", media: media({ durationMs: 120_000 }), timeline: timeline(120_000, [[0, 90_000]]) };
const options = { bridgeGapMs: 1_000, caseInsensitive: true };

describe("proposeLinks", () => {
  it("proposes A → B around either video when the flight runs through the seam", () => {
    expect(proposeLinks([A, B], A.path, options)).toEqual([{ from: A.path, to: B.path }]);
    expect(proposeLinks([B, A], B.path, options)).toEqual([{ from: A.path, to: B.path }]);
  });

  it("LNK-02: needs the same folder, container, resolution and codec", () => {
    const moved = { ...B, path: "D:/other/ORQA0010.MP4" };
    expect(proposeLinks([A, moved], A.path, options)).toEqual([]);
    for (const change of [{ container: "avi" }, { width: 720 }, { height: 480 }, { codec: "hevc" }]) {
      expect(proposeLinks([A, { ...B, media: media({ ...change, durationMs: 120_000 }) }], A.path, options)).toEqual([]);
    }
  });

  it("LNK-02: compares folders the way the file system does", () => {
    const upper = { ...B, path: "D:/DVR/ORQA0010.MP4" };
    expect(proposeLinks([A, upper], A.path, options)).toHaveLength(1);
    expect(proposeLinks([A, upper], A.path, { ...options, caseInsensitive: false })).toEqual([]);
  });

  it("LNK-03: needs a kept segment reaching the end of A and one from the start of B, within bridgeGapMs", () => {
    const nearEnd = { ...A, timeline: timeline(300_000, [[20_000, 299_200]]) };
    const nearStart = { ...B, timeline: timeline(120_000, [[800, 90_000]]) };
    expect(proposeLinks([nearEnd, nearStart], A.path, options)).toHaveLength(1);

    const endsEarly = { ...A, timeline: timeline(300_000, [[20_000, 290_000]]) };
    const startsLate = { ...B, timeline: timeline(120_000, [[5_000, 90_000]]) };
    expect(proposeLinks([endsEarly, B], A.path, options)).toEqual([]);
    expect(proposeLinks([A, startsLate], A.path, options)).toEqual([]);
  });

  it("LNK-03: needs both videos scanned", () => {
    const { timeline: _, ...unscanned } = B;
    expect(proposeLinks([A, unscanned], A.path, options)).toEqual([]);
  });

  it("LNK-07: keeps a link the user made rather than proposing a second one", () => {
    const C: LibraryEntry = { ...B, path: "D:/dvr/ORQA0042.MP4" };
    expect(proposeLinks([{ ...A, next: C.path }, B, C], B.path, options)).toEqual([]);
    const Z: LibraryEntry = { ...A, path: "D:/dvr/ORQA0001.MP4", next: B.path };
    expect(proposeLinks([A, B, Z], A.path, options)).toEqual([]);
  });

  it("proposes nothing for a video already linked to its successor", () => {
    expect(proposeLinks([{ ...A, next: B.path }, B], A.path, options)).toEqual([]);
  });
});

const frame = (width: number, height: number, pixel: (x: number, y: number) => number): RgbFrame => {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.fill(pixel(x, y), (y * width + x) * 3, (y * width + x) * 3 + 3);
  }
  return { timeMs: 0, width, height, data };
};

describe("frameSimilarity (LNK-04)", () => {
  const scene = frame(16, 12, (x, y) => (x * 13 + y * 7) % 256);

  it("is 1 for the same picture and above the threshold for a slightly brighter one", () => {
    expect(frameSimilarity(scene, scene)).toBeCloseTo(1, 6);
    const brighter = frame(16, 12, (x, y) => Math.min(255, ((x * 13 + y * 7) % 256) + 20));
    expect(frameSimilarity(scene, brighter)).toBeGreaterThan(LINK_SIMILARITY);
  });

  it("is low for an unrelated picture", () => {
    const other = frame(16, 12, (x, y) => (x % 2 === y % 2 ? 0 : 255));
    expect(frameSimilarity(scene, other)).toBeLessThan(LINK_SIMILARITY);
  });

  it("LNK-04: different resolutions mean no link, not an error", () => {
    expect(frameSimilarity(scene, frame(8, 6, () => 0))).toBe(0);
  });

  it("is 0 when a frame is flat, since a flat frame says nothing about continuity", () => {
    expect(frameSimilarity(frame(16, 12, () => 0), frame(16, 12, () => 0))).toBe(0);
  });
});

describe("decideJoin (LNK-04, LNK-06)", () => {
  // ORQA0214 was recorded from 20:18:10 for 300 s; ORQA0215 from 20:23:11, one second after it ended
  const a = (o: Partial<LibraryEntry> = {}): LibraryEntry => ({ ...A, media: media({ durationMs: 300_000, recordedAt: "2020-06-30T20:18:10.000Z" }), ...o });
  const b = (o: Partial<LibraryEntry> = {}): LibraryEntry => ({ ...B, media: media({ durationMs: 300_000, recordedAt: "2020-06-30T20:23:11.000Z" }), ...o });
  const untimed = (e: LibraryEntry, modifiedAt = ""): LibraryEntry => {
    const { recordedAt: _, ...rest } = e.media as MediaInfo;
    return { ...e, media: rest, modifiedAt };
  };

  it("joins when the frames match and the recordings follow on, or say nothing", () => {
    expect(decideJoin(0.9, a(), b())).toEqual({ kind: "join" });
    expect(decideJoin(0.9, untimed(a()), untimed(b()))).toEqual({ kind: "join" });
  });

  it("LNK-06: frames that match but recordings an hour apart are a join to check", () => {
    const later = b({ media: media({ durationMs: 300_000, recordedAt: "2020-06-30T21:23:11.000Z" }) });
    expect(decideJoin(0.9, a(), later)).toEqual({ kind: "check", reason: { kind: "recordedApart", gapMs: 3_601_000 } });
  });

  it("LNK-06: close frames are a join when the container times follow on", () => {
    expect(decideJoin(0.62, a(), b())).toEqual({ kind: "join" });
  });

  it("LNK-06: close frames are a join to check when only the file dates follow on", () => {
    // modified when each recording ended: B ended 300 s after A did
    const dated = decideJoin(0.62, untimed(a(), "2020-06-30T20:23:10.000Z"), untimed(b(), "2020-06-30T20:28:10.000Z"));
    expect(dated).toEqual({ kind: "check", reason: { kind: "datesOnly", similarity: 0.62 } });
  });

  it("LNK-06: file dates never count against a join: copying and re-muxing change them", () => {
    expect(decideJoin(0.9, untimed(a(), "2019-09-24T01:40:02.000Z"), untimed(b(), "2019-09-24T01:17:54.000Z"))).toEqual({ kind: "join" });
    expect(decideJoin(0.62, untimed(a(), "2019-09-24T01:40:02.000Z"), untimed(b(), "2019-09-24T01:17:54.000Z"))).toEqual({ kind: "none" });
  });

  it("no join when the frames are unalike, whatever the times say", () => {
    expect(decideJoin(0.3, a(), b())).toEqual({ kind: "none" });
  });
});
