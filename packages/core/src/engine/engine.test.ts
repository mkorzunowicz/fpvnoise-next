import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { EncodeOptions, OutputFile } from "../model.js";
import { LINK_SIMILARITY } from "../link/index.js";
import type { Cutter, FrameSource } from "../ports.js";
import { CLASSIFIER_FRAME_HEIGHT, DEFAULT_POST_PROCESS, ScanCancelledError } from "../scan/index.js";
import { fakeVideo, sourceWith } from "../testing/fakeVideo.js";
import { createEngine, loadDetector } from "./index.js";

const FIVE_MINUTES = 300_000;

function recordingCutter(): Cutter & { written: OutputFile[]; encodes: (EncodeOptions | undefined)[] } {
  return {
    written: [],
    encodes: [],
    async write(file, o) {
      this.written.push(file);
      this.encodes.push(o.encode);
      return { path: file.path, sizeBytes: 100, durationMs: file.parts.reduce((t, p) => t + p.endMs - p.startMs, 0) };
    },
    async encoders() {
      return { h264: "libopenh264", av1: "libsvtav1" };
    },
  };
}

function engineFor(video: ReturnType<typeof fakeVideo>, cutter = recordingCutter()) {
  return createEngine(
    { source: video.source, cutter },
    { classify: video.classify, version: "stage1-0+stage2-0" },
    { now: () => "2026-12-10T12:00:00.000Z" },
  );
}

describe("createEngine (ADR 0006)", () => {
  const options = { stepMs: 5_000, postProcess: DEFAULT_POST_PROCESS };

  it("scans a video into a timeline that records the detector and settings (LIB-14)", async () => {
    const video = fakeVideo({ durationMs: FIVE_MINUTES, ranges: [{ startMs: 100_000, endMs: 130_000, label: "noise" }] });

    const result = await engineFor(video).scan("v.mp4", options);

    expect(result.timeline).toEqual({
      durationMs: FIVE_MINUTES,
      segments: [
        { startMs: 0, endMs: 100_000, origin: "detected" },
        { startMs: 130_000, endMs: FIVE_MINUTES, origin: "detected" },
      ],
      scan: { detectorVersion: "stage1-0+stage2-0", stepMs: 5_000, finishedAt: "2026-12-10T12:00:00.000Z" },
      edited: false,
      // DET-04: kept with the timeline, so new settings apply without a scan, after a restart too
      raw: [{ startMs: 0, endMs: 100_000 }, { startMs: 130_000, endMs: FIVE_MINUTES }],
    });
    expect(result.media.durationMs).toBe(FIVE_MINUTES);
    expect(result.verdicts.length).toBeGreaterThan(FIVE_MINUTES / 5_000);
    expect(result.raw).toHaveLength(2);
  });

  it("reports progress that only moves forward and reaches the end", async () => {
    const seen: number[] = [];
    await engineFor(fakeVideo({ durationMs: FIVE_MINUTES })).scan("v.mp4", { ...options, onProgress: (p) => seen.push(p.doneMs) });
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(FIVE_MINUTES);
  });

  it("DET-08: reports each kept range as soon as it is found, the same ones the result holds", async () => {
    const video = fakeVideo({ durationMs: FIVE_MINUTES, ranges: [{ startMs: 100_000, endMs: 130_000, label: "noise" }] });
    const found: { startMs: number; endMs: number }[] = [];
    let foundBeforeEnd = 0;

    const result = await engineFor(video).scan("v.mp4", {
      ...options,
      onSegment: (s) => found.push(s),
      onProgress: (p) => {
        if (p.doneMs < p.durationMs) foundBeforeEnd = found.length;
      },
    });

    expect(found).toEqual(result.raw);
    expect(foundBeforeEnd).toBeGreaterThan(0);
  });

  it("DET-07: a cancelled scan throws and yields no timeline", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(engineFor(fakeVideo({ durationMs: FIVE_MINUTES })).scan("v.mp4", { ...options, signal: controller.signal }))
      .rejects.toBeInstanceOf(ScanCancelledError);
  });

  it("saves through the cutter and tells which detector it runs", async () => {
    const cutter = recordingCutter();
    const engine = engineFor(fakeVideo({ durationMs: FIVE_MINUTES }), cutter);
    const file = { path: "d/split/v_1.mp4", parts: [{ source: "v.mp4", startMs: 0, endMs: 1_000 }] };

    expect(await engine.save(file, { overwrite: false })).toEqual({ path: file.path, sizeBytes: 100, durationMs: 1_000 });
    expect(cutter.written).toEqual([file]);
    expect(engine.detectorVersion).toBe("stage1-0+stage2-0");
  });

  it("OUT-15: passes the re-encode choice to the cutter, and says which codecs this machine can encode", async () => {
    const cutter = recordingCutter();
    const engine = engineFor(fakeVideo({ durationMs: FIVE_MINUTES }), cutter);
    const file = { path: "d/split/v_1.mp4", parts: [{ source: "v.AVI", startMs: 0, endMs: 1_000 }] };
    const encode: EncodeOptions = { codec: "av1", maxHeight: 720, videoKbps: 3_000 };

    await engine.save(file, { overwrite: false, encode });
    expect(cutter.encodes).toEqual([encode]);
    expect(await engine.encoders()).toEqual({ h264: "libopenh264", av1: "libsvtav1" });
  });

  it("LIB-08: takes a thumbnail frame at the requested height", async () => {
    const frame = await engineFor(fakeVideo({ durationMs: FIVE_MINUTES })).thumbnail("v.mp4", 3_000);
    expect(frame.timeMs).toBe(3_000);
  });

  it("LNK-04: compares the last frame of A with the first frame of B", async () => {
    // two 30 fps videos; A's last frame and B's first show one scene, C shows another
    const scene = (seed: number): Uint8Array => Uint8Array.from({ length: 16 * 12 * 3 }, (_, i) => (Math.floor(i / 3) * seed) % 251);
    const pictures: Record<string, Uint8Array> = { "A.mp4": scene(13), "B.mp4": scene(13), "C.mp4": scene(101) };
    const asked: string[] = [];
    const source: FrameSource = sourceWith({
      probe: async () => ({ durationMs: 20_000, frameDurationMs: 1000 / 30, width: 16, height: 12, fps: 30, codec: "h264", container: "mp4" }),
      frames: async (uri, request) => {
        asked.push(`${uri}@${request.timeMs}h${request.height}`);
        return [{ timeMs: request.timeMs, width: 16, height: 12, data: pictures[uri] as Uint8Array }];
      },
      keyframes: async () => [],
    });
    const engine = createEngine({ source, cutter: recordingCutter() }, { classify: async () => ({ label: "clean", pNoise: 0, stage: "features" }), version: "v" });

    expect(await engine.continuity("A.mp4", "B.mp4")).toBeCloseTo(1, 6);
    expect(await engine.continuity("A.mp4", "C.mp4")).toBeLessThan(LINK_SIMILARITY);
    // the last frame starts at 19_966.67 ms: asked for at a whole millisecond (DET-02)
    expect(asked.slice(0, 2)).toEqual([`A.mp4@19966h${CLASSIFIER_FRAME_HEIGHT}`, `B.mp4@0h${CLASSIFIER_FRAME_HEIGHT}`]);
  });
});

describe("loadDetector (CLS-11)", () => {
  const stage1 = (JSON.parse(readFileSync(new URL("../classifier/fixtures/stage1-golden.json", import.meta.url), "utf8")) as { bundle: unknown }).bundle;
  const runner = { load: async () => {}, dispose: async () => {}, run: async () => ({ dims: [3, 4], data: new Float32Array(12) }) };

  it("names the detector after both stages, or says stage 2 is missing", () => {
    // the golden fixture's version changes when it is retrained
    const version = (stage1 as { version: string }).version;
    expect(loadDetector(stage1, { meta: { version: "stage2-0", cutThreshold: 0.73 }, runner }).version).toBe(`${version}+stage2-0`);
    expect(loadDetector(stage1).version).toBe(`${version}+features-only`);
  });

  it("refuses a stage 2 bundle without a usable cut threshold", () => {
    expect(() => loadDetector(stage1, { meta: { version: "x", cutThreshold: 0.2 }, runner })).toThrow(/cutThreshold/);
  });
});
