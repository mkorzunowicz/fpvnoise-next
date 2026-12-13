/**
 * A scripted video for tests: a frame grid, and the time ranges that are noise (or another label).
 * Its frame source behaves like a real one (frames start on the grid, a request returns the first
 * frame at or after the requested time), and its classifier reads the label back out of the frame,
 * so a scanner under test only ever sees the ports.
 */
import type { FrameLabel, FrameVerdict, MediaInfo } from "../model.js";
import type { FrameRequest, FrameSource, RgbFrame } from "../ports.js";

export interface FakeVideoScript {
  durationMs: number;
  /** Defaults to 40 ms (25 fps). */
  frameMs?: number;
  /**
   * Half-open ranges with a label other than clean. A frame takes the label of the range its start
   * falls in, and its `pNoise` when given (otherwise 1 for noise and blank, 0 for the rest).
   */
  ranges?: Array<{ startMs: number; endMs: number; label: FrameLabel; pNoise?: number }>;
}

const LABELS: readonly FrameLabel[] = ["clean", "breakup", "noise", "blank"];

export interface FakeVideo {
  source: FrameSource;
  classify: (frames: RgbFrame[]) => Promise<FrameVerdict>;
  /** Times of every frame the scanner asked to classify, in order. */
  classified: number[];
}

export function fakeVideo(script: FakeVideoScript): FakeVideo {
  const frameMs = script.frameMs ?? 40;
  const frameCount = Math.ceil(script.durationMs / frameMs);
  const frameTime = (k: number): number => Math.round(k * frameMs);
  const rangeAt = (timeMs: number) => script.ranges?.find((r) => r.startMs <= timeMs && timeMs < r.endMs);

  const frameAt = (k: number): RgbFrame => {
    const timeMs = frameTime(k);
    const range = rangeAt(timeMs);
    // byte 0: the label; byte 1: pNoise in hundredths plus one, 0 when the range gives none
    const p = range?.pNoise === undefined ? 0 : Math.round(range.pNoise * 100) + 1;
    return { timeMs, width: 1, height: 1, data: Uint8Array.of(LABELS.indexOf(range?.label ?? "clean"), p, 0) };
  };

  const media: MediaInfo = {
    durationMs: script.durationMs,
    frameDurationMs: frameMs,
    width: 720,
    height: 480,
    fps: 1000 / frameMs,
    codec: "h264",
    container: "mp4",
  };

  const classified: number[] = [];

  const source = sourceWith({
    probe: async () => media,
    frames: async (_uri: string, request: FrameRequest) => {
      // Math.max also turns the -0 that Math.ceil gives for tiny negatives into 0
      let k = Math.max(0, Math.ceil(request.timeMs / frameMs - 1e-9));
      while (frameTime(k) < request.timeMs) k += 1;
      if (k >= frameCount) {
        throw new RangeError(`asked for a frame at ${request.timeMs} ms, after the last frame`);
      }
      const frames = [frameAt(k)];
      if (request.count === 2 && k + 1 < frameCount) frames.push(frameAt(k + 1));
      return frames;
    },
    keyframes: async () => [],
  });

  const classify = async (frames: RgbFrame[]): Promise<FrameVerdict> => {
    const frame = frames[0];
    if (!frame) throw new Error("classify called with no frames");
    classified.push(frame.timeMs);
    const label = LABELS[frame.data[0] ?? 0] ?? "clean";
    const isNoise = label === "noise" || label === "blank";
    const given = frame.data[1] ?? 0;
    return { label, pNoise: given > 0 ? (given - 1) / 100 : isNoise ? 1 : 0, stage: "features" };
  };

  return { source, classify, classified };
}

/**
 * A frame source whose `framesAt` asks `frames` once per request, in order: a test that wraps
 * `frames` (to watch or change requests) sees batched requests too.
 */
export function sourceWith(source: Omit<FrameSource, "framesAt">): FrameSource {
  return {
    ...source,
    framesAt: async (uri, requests, signal) => {
      const all: RgbFrame[][] = [];
      for (const request of requests) all.push(await source.frames(uri, request, signal));
      return all;
    },
  };
}
