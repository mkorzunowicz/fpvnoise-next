/**
 * The FrameSource rules every FFmpeg runner shares (DET-02, OUT-08): probe once per video, batch
 * requests by height, take the first frames at or after each time, and let the last frame stand in
 * near the end. A backend only runs ffprobe and decodes: FFmpeg processes on desktop (index.ts),
 * libav.js with WebCodecs in the browser (apps/web). No Node imports.
 */
import type { CancelSignal, FrameRequest, FrameSource, MediaInfo, RgbFrame } from "@fpvnoise/core";
import { atOrAfter, FfmpegError, inLastFrameWindow, keyframeArgs, parseKeyframes, parseProbe, probeArgs, type Probed } from "./recipes.js";

export interface DecodeInput {
  /** Seek here (ms from the video's start), then decode. */
  fromMs: number;
  /** How many frames to decode from the frame the seek lands on. */
  frames: number;
}

export interface FfmpegBackend {
  /** ffprobe's standard output for these arguments (the last one is `uri`). */
  ffprobe(args: string[], uri: string, signal?: CancelSignal): Promise<string>;
  /**
   * Per input, up to `frames` frames from where a seek to `fromMs` lands (which may be a frame
   * early), RGB24 at `height` (FFmpeg's `scale=-2:height:flags=area`), each with its real time
   * counted from `startMs`.
   */
  decode(uri: string, inputs: readonly DecodeInput[], height: number, startMs: number, signal?: CancelSignal): Promise<RgbFrame[][]>;
  /**
   * The time of the video's last packet (ms from `startMs`), looked for from lastFrameWindowStartMs;
   * null if none. A time `decode` returns that frame for when asked from it.
   */
  lastPacketMs(uri: string, media: MediaInfo, startMs: number, signal?: CancelSignal): Promise<number | null>;
}

export function createFrameSourceOn(backend: FfmpegBackend): FrameSource {
  const probes = new Map<string, Promise<Probed>>();

  const probeOnce = (uri: string, signal?: CancelSignal): Promise<Probed> => {
    let probed = probes.get(uri);
    if (!probed) {
      probed = backend.ffprobe(probeArgs(uri), uri, signal).then((json) => parseProbe(json, uri));
      probes.set(uri, probed);
      probed.catch(() => probes.delete(uri));
    }
    return probed;
  };

  const decode = async (uri: string, inputs: readonly DecodeInput[], height: number, signal?: CancelSignal): Promise<RgbFrame[][]> => {
    const { startMs } = await probeOnce(uri, signal);
    return backend.decode(uri, inputs, height, startMs, signal);
  };

  /** The last frame, for a time in its window (inLastFrameWindow); undefined for any other time. */
  const lastFrame = async (uri: string, request: FrameRequest, height: number, signal?: CancelSignal): Promise<RgbFrame | undefined> => {
    const { media, startMs } = await probeOnce(uri, signal);
    if (!inLastFrameWindow(request, media)) return undefined;
    const lastMs = await backend.lastPacketMs(uri, media, startMs, signal);
    if (lastMs === null || lastMs > request.timeMs) return undefined;
    const [frames = []] = await decode(uri, [{ fromMs: lastMs, frames: 2 }], height, signal);
    return frames.at(-1);
  };

  const framesAtOneHeight = async (uri: string, requests: FrameRequest[], signal?: CancelSignal): Promise<RgbFrame[][]> => {
    const height = requests[0]?.height ?? 0;
    // per request: one frame more than asked (a seek can land a frame early, dropped by atOrAfter)
    const decoded = await decode(uri, requests.map((r) => ({ fromMs: r.timeMs, frames: r.count + 1 })), height, signal);
    const results: RgbFrame[][] = [];
    for (const [i, request] of requests.entries()) {
      const wanted = atOrAfter(decoded[i] ?? [], request);
      if (wanted.length > 0) {
        results.push(wanted);
        continue;
      }
      const last = await lastFrame(uri, request, height, signal);
      if (!last) throw new FfmpegError(`no frame at ${request.timeMs} ms in ${uri}`);
      results.push([last]);
    }
    return results;
  };

  /** Requests of different heights are decoded separately (a backend may need one frame size per run). */
  const framesAt = async (uri: string, requests: readonly FrameRequest[], signal?: CancelSignal): Promise<RgbFrame[][]> => {
    const results: RgbFrame[][] = requests.map(() => []);
    for (const height of new Set(requests.map((r) => r.height))) {
      const group = requests.flatMap((request, i) => (request.height === height ? [{ request, i }] : []));
      const frames = await framesAtOneHeight(uri, group.map((g) => g.request), signal);
      group.forEach((g, k) => (results[g.i] = frames[k] ?? []));
    }
    return results;
  };

  return {
    probe: async (uri, signal) => (await probeOnce(uri, signal)).media,
    frames: async (uri, request, signal) => {
      const [frames] = await framesAt(uri, [request], signal);
      return frames ?? [];
    },
    framesAt,
    keyframes: async (uri, fromMs, toMs, signal) => {
      const { startMs } = await probeOnce(uri, signal);
      return parseKeyframes(await backend.ffprobe(keyframeArgs(uri, fromMs, toMs, startMs), uri, signal), fromMs, toMs, startMs);
    },
  };
}
