import { describe, expect, it } from "vitest";
import { fakeVideo, sourceWith } from "../testing/fakeVideo.js";
import { ScanCancelledError, scanVideo, type ScanProgress, type RawSegment } from "./index.js";
import type { FrameRequest } from "../ports.js";

const FIVE_MINUTES = 300_000;

describe("scanVideo", () => {
  it("keeps the whole video when there is no noise", async () => {
    const video = fakeVideo({ durationMs: FIVE_MINUTES });

    const result = await scanVideo("v.mp4", video, { stepMs: 5_000 });

    expect(result.segments).toEqual([{ startMs: 0, endMs: FIVE_MINUTES }]);
  });

  it("DET-02: finds noise boundaries to the exact frame", async () => {
    // noise from the frame at 100_000 up to (not including) the frame at 130_000
    const video = fakeVideo({
      durationMs: FIVE_MINUTES,
      ranges: [{ startMs: 100_000, endMs: 130_000, label: "noise" }],
    });

    const result = await scanVideo("v.mp4", video, { stepMs: 5_000 });

    expect(result.segments).toEqual([
      { startMs: 0, endMs: 100_000 },
      { startMs: 130_000, endMs: FIVE_MINUTES },
    ]);
  });

  it("typical DVR file: noise before and after the flight, boundaries between frames", async () => {
    const video = fakeVideo({
      durationMs: FIVE_MINUTES,
      ranges: [
        { startMs: 0, endMs: 12_010, label: "noise" },
        { startMs: 100_000, endMs: 101_000, label: "breakup" },
        { startMs: 250_005, endMs: FIVE_MINUTES, label: "blank" },
      ],
    });

    const result = await scanVideo("v.mp4", video, { stepMs: 5_000 });

    // the frame at 12_000 is still noise; the one at 250_000 is still footage
    expect(result.segments).toEqual([{ startMs: 12_040, endMs: 250_040 }]);
  });

  it("DET-14: looks closer around a kept sample that nearly got cut, and finds the noise the coarse pass stepped over", async () => {
    // static from 50.5 s to the end, broken by a moment the classifier calls breakup with p 0.68:
    // the coarse samples land on 50 s (clean), 55 s (that breakup) and the last frame (clean)
    const video = fakeVideo({
      durationMs: 60_000,
      ranges: [
        { startMs: 50_500, endMs: 54_000, label: "noise" },
        { startMs: 54_000, endMs: 55_500, label: "breakup", pNoise: 0.68 },
        { startMs: 55_500, endMs: 59_000, label: "noise" },
      ],
    });

    const result = await scanVideo("v.mp4", video, { stepMs: 5_000 });

    expect(result.segments).toEqual([
      { startMs: 0, endMs: 50_520 },
      { startMs: 54_000, endMs: 55_520 },
      { startMs: 59_000, endMs: 60_000 },
    ]);
  });

  it("DET-14: a breakup sample the classifier is sure of costs no extra frames", async () => {
    const video = fakeVideo({ durationMs: 60_000, ranges: [{ startMs: 54_000, endMs: 56_000, label: "breakup", pNoise: 0.2 }] });

    const result = await scanVideo("v.mp4", video, { stepMs: 5_000 });

    expect(result.segments).toEqual([{ startMs: 0, endMs: 60_000 }]);
    expect(video.classified).toHaveLength(13); // 0, 5, … 55 s and the last frame
  });

  it("classifies a few dozen frames, not every frame", async () => {
    const video = fakeVideo({
      durationMs: FIVE_MINUTES,
      ranges: [{ startMs: 100_000, endMs: 130_000, label: "noise" }],
    });

    await scanVideo("v.mp4", video, { stepMs: 5_000 });

    // 61 coarse samples + about 7 per boundary, against 7_500 frames in the video
    expect(video.classified.length).toBeLessThan(100);
  });

  it("works on a fractional frame grid (29.97 fps)", async () => {
    const frameMs = 1000 / 29.97;
    const video = fakeVideo({
      durationMs: 60_000,
      frameMs,
      ranges: [{ startMs: 20_000, endMs: 40_000, label: "noise" }],
    });

    const result = await scanVideo("v.mp4", video, { stepMs: 5_000 });

    // frame 600 starts at 20_020 ms (20_000 falls inside frame 599), frame 1199 at 40_007 ms
    expect(result.segments).toEqual([
      { startMs: 0, endMs: 20_020 },
      { startMs: 40_007, endMs: 60_000 },
    ]);
  });

  it("DET-02: asks for frames only at integer milliseconds, the last one included (30 fps)", async () => {
    const video = fakeVideo({ durationMs: 20_000, frameMs: 1000 / 30 });
    const requested: number[] = [];
    const source = sourceWith({
      ...video.source,
      frames: async (uri: string, request: FrameRequest) => {
        requested.push(request.timeMs);
        return video.source.frames(uri, request);
      },
    });

    await scanVideo("v.mp4", { source, classify: video.classify }, { stepMs: 5_000 });

    expect(requested.filter((t) => !Number.isInteger(t))).toEqual([]);
    // the last frame starts at 19_966.67 ms; a seek to 19_967 would land after it
    expect(requested.at(-1)).toBe(19_966);
  });

  it("DET-02: finishes, within a frame of the boundary, when the source returns the frame showing at a time", async () => {
    // FFmpeg on 30 fps AVI returns the frame on screen at the requested time, which can start before it
    const frameMs = 1000 / 30;
    const video = fakeVideo({ durationMs: 20_000, frameMs, ranges: [{ startMs: 0, endMs: 5_000, label: "noise" }] });
    let requests = 0;
    const source = sourceWith({
      ...video.source,
      frames: async (uri: string, request: FrameRequest) => {
        requests += 1;
        if (requests > 1_000) throw new Error("the scan does not finish");
        const showing = Math.round(Math.floor(request.timeMs / frameMs + 1e-9) * frameMs);
        return video.source.frames(uri, { ...request, timeMs: showing });
      },
    });

    const result = await scanVideo("v.mp4", { source, classify: video.classify }, { stepMs: 5_000 });

    expect(result.segments).toEqual([{ startMs: 5_000, endMs: 20_000 }]);
  });

  it("DET-13: asks for the coarse samples in batches and bisects one frame at a time, with the same result", async () => {
    const video = fakeVideo({ durationMs: FIVE_MINUTES, ranges: [{ startMs: 100_000, endMs: 130_000, label: "noise" }] });
    const batches: number[][] = [];
    const single: number[] = [];
    const source = {
      ...video.source,
      frames: async (uri: string, request: FrameRequest) => {
        single.push(request.timeMs);
        return video.source.frames(uri, request);
      },
      framesAt: async (uri: string, requests: readonly FrameRequest[]) => {
        batches.push(requests.map((r) => r.timeMs));
        return video.source.framesAt(uri, requests);
      },
    };

    const result = await scanVideo("v.mp4", { source, classify: video.classify }, { stepMs: 5_000 });

    // 0, 5_000, …, 295_000 and the last frame at 299_960: 61 coarse samples in 16s
    expect(batches.map((b) => b.length)).toEqual([16, 16, 16, 13]);
    expect(batches.flat()).toEqual([...Array.from({ length: 60 }, (_, k) => k * 5_000), 299_960]);
    // bisection only between the samples on each side of a boundary
    expect(single.length).toBeGreaterThan(0);
    expect(single.every((t) => (t > 95_000 && t < 100_000) || (t > 125_000 && t < 130_000))).toBe(true);
    expect(result.segments).toEqual([
      { startMs: 0, endMs: 100_000 },
      { startMs: 130_000, endMs: FIVE_MINUTES },
    ]);
  });

  it("TL-08: returns every classified frame in time order, with what decided it", async () => {
    const video = fakeVideo({ durationMs: 20_000, ranges: [{ startMs: 8_000, endMs: 20_000, label: "noise" }] });

    const { verdicts } = await scanVideo("v.mp4", video, { stepMs: 5_000 });

    const times = verdicts.map((v) => v.timeMs);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(verdicts[0]).toEqual({ timeMs: 0, label: "clean", pNoise: 0, stage: "features" });
    expect(verdicts.at(-1)).toEqual({ timeMs: 19_960, label: "noise", pNoise: 1, stage: "features" });
  });
});

describe("scanVideo while it runs", () => {
  const noisyMiddle = () =>
    fakeVideo({ durationMs: FIVE_MINUTES, ranges: [{ startMs: 100_000, endMs: 130_000, label: "noise" }] });

  it("DET-07: stops classifying and rejects once cancelled", async () => {
    const video = noisyMiddle();
    const controller = new AbortController();
    const classify: typeof video.classify = async (frames) => {
      if (video.classified.length === 10) controller.abort();
      return video.classify(frames);
    };

    const scan = scanVideo("v.mp4", { source: video.source, classify }, { stepMs: 5_000, signal: controller.signal });

    await expect(scan).rejects.toBeInstanceOf(ScanCancelledError);
    expect(video.classified.length).toBe(11);
  });

  it("DET-07: a cancel while the next batch is being fetched rejects as cancelled, and nothing is left unhandled", async () => {
    const video = noisyMiddle();
    const controller = new AbortController();
    const source = {
      ...video.source,
      // like the FFmpeg adapter: a cancel kills the batch's process, which rejects with its own error
      framesAt: (uri: string, requests: readonly FrameRequest[]) =>
        requests[0]?.timeMs === 0
          ? video.source.framesAt(uri, requests)
          : new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("ffmpeg killed")))),
    };
    const classify: typeof video.classify = async (frames) => {
      if (video.classified.length === 3) controller.abort();
      return video.classify(frames);
    };

    const scan = scanVideo("v.mp4", { source, classify }, { stepMs: 5_000, signal: controller.signal });

    await expect(scan).rejects.toBeInstanceOf(ScanCancelledError);
  });

  it("DET-08: reports each segment as soon as both its ends are known", async () => {
    const video = noisyMiddle();
    const reported: Array<{ segment: RawSegment; classifiedSoFar: number }> = [];

    const result = await scanVideo("v.mp4", video, {
      stepMs: 5_000,
      onSegment: (segment) => reported.push({ segment, classifiedSoFar: video.classified.length }),
    });

    expect(reported.map((r) => r.segment)).toEqual(result.segments);
    expect(reported[0]?.classifiedSoFar).toBeLessThan(video.classified.length / 2);
  });

  it("DET-08: reports progress through the video, ending at its duration", async () => {
    const video = noisyMiddle();
    const progress: ScanProgress[] = [];

    await scanVideo("v.mp4", video, { stepMs: 5_000, onProgress: (p) => progress.push(p) });

    const done = progress.map((p) => p.doneMs);
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect(new Set(progress.map((p) => p.phase))).toEqual(new Set(["coarse", "refine"]));
    expect(progress.at(-1)).toEqual({ phase: "coarse", doneMs: FIVE_MINUTES, durationMs: FIVE_MINUTES });
  });
});
