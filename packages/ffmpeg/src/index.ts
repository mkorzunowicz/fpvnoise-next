/**
 * FFmpeg-backed adapters for Node (CLI, desktop, dataset tools). FFmpeg always runs as a separate
 * process with an argument array (ADR 0004, docs/agents/media.md). Spec: 10-platform-adapters.
 */
import path from "node:path";
import type { CancelSignal, FrameRequest, FrameSource, MediaInfo, RgbFrame } from "@fpvnoise/core";
import { FfmpegError, run, seconds } from "./run.js";

export { FfmpegError } from "./run.js";
export { createCutter } from "./cutter.js";
export { createPreviewer, PREVIEW_HEIGHT, type Previewer, type PreviewOptions } from "./preview.js";

export interface FfmpegTools {
  ffmpeg: string;
  ffprobe: string;
}

/** The ffmpeg and ffprobe executables in `dir`. */
export function ffmpegTools(dir: string): FfmpegTools {
  const exe = process.platform === "win32" ? ".exe" : "";
  return { ffmpeg: path.join(dir, `ffmpeg${exe}`), ffprobe: path.join(dir, `ffprobe${exe}`) };
}

function parseRate(rate: unknown): number {
  if (typeof rate !== "string") return 0;
  const [num, den] = rate.split("/").map(Number);
  if (!num || !den) return 0;
  return num / den;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

interface Probed {
  media: MediaInfo;
  startMs: number;
}

export function createFrameSource(tools: FfmpegTools): FrameSource {
  const probes = new Map<string, Promise<Probed>>();

  const probeOnce = (uri: string, signal?: CancelSignal): Promise<Probed> => {
    let probed = probes.get(uri);
    if (!probed) {
      probed = probeFile(uri, signal);
      probes.set(uri, probed);
      probed.catch(() => probes.delete(uri));
    }
    return probed;
  };

  const probeFile = async (uri: string, signal?: CancelSignal): Promise<Probed> => {
    const { stdout } = await run(
      tools.ffprobe,
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,width,height,avg_frame_rate,r_frame_rate:format=duration,format_name,start_time:format_tags=creation_time",
        "-of", "json",
        uri,
      ],
      uri,
      signal,
    );
    const json = asRecord(JSON.parse(stdout.toString("utf8")) as unknown);
    const stream = asRecord((json["streams"] as unknown[] | undefined)?.[0]);
    const format = asRecord(json["format"]);
    const fps = parseRate(stream["avg_frame_rate"]) || parseRate(stream["r_frame_rate"]);
    const durationS = Number(format["duration"]);
    const width = Number(stream["width"]);
    const height = Number(stream["height"]);
    if (!fps || !Number.isFinite(durationS) || !width || !height) {
      throw new FfmpegError(`${uri} has no readable video stream (fps ${fps}, duration ${String(format["duration"])})`);
    }
    return {
      media: {
        durationMs: Math.round(durationS * 1000),
        frameDurationMs: 1000 / fps,
        width,
        height,
        fps,
        codec: String(stream["codec_name"] ?? "unknown"),
        container: String(format["format_name"] ?? "unknown"),
        ...recordedAt(asRecord(format["tags"])["creation_time"]),
      },
      startMs: Math.round((Number(format["start_time"]) || 0) * 1000),
    };
  };

  /**
   * Frames for many times in one FFmpeg run, which costs one process start instead of one each
   * (see `decode`). `concat` needs one frame size, so requests of different heights run separately.
   */
  const framesAt = async (uri: string, requests: readonly FrameRequest[], signal?: CancelSignal): Promise<RgbFrame[][]> => {
    const results: RgbFrame[][] = requests.map(() => []);
    for (const height of new Set(requests.map((r) => r.height))) {
      const group = requests.flatMap((request, i) => (request.height === height ? [{ request, i }] : []));
      const frames = await framesAtOneHeight(uri, group.map((g) => g.request), signal);
      group.forEach((g, k) => (results[g.i] = frames[k] ?? []));
    }
    return results;
  };

  /**
   * Up to `frames` frames FFmpeg decodes from each input's time, per input. Each input is its own
   * seek (-ss before -i seeks fast, then decodes up to the exact frame; -copyts keeps real
   * timestamps) and its own chain, which logs each frame's real time with showinfo; concat then
   * writes the chains out in order. `concat` needs one frame size.
   */
  const decode = async (
    uri: string,
    inputs: ReadonlyArray<{ fromMs: number; frames: number }>,
    height: number,
    signal?: CancelSignal,
  ): Promise<RgbFrame[][]> => {
    const { startMs } = await probeOnce(uri, signal);
    const args = ["-hide_banner", "-nostdin", "-loglevel", "info", "-copyts"];
    for (const input of inputs) args.push("-ss", seconds(input.fromMs + startMs), "-i", uri);
    const chains = inputs.map(
      (input, i) => `[${i}:v]trim=end_frame=${input.frames},scale=-2:${height}:flags=area,showinfo,setpts=PTS-STARTPTS[v${i}]`,
    );
    const joined = `${inputs.map((_, i) => `[v${i}]`).join("")}concat=n=${inputs.length}:v=1:a=0[out]`;
    // passthrough: the default constant-rate output drops frames that sit closer than its rate
    // (variable frame rate DVR files), and the frames below are matched to the log by order
    args.push("-filter_complex", `${chains.join(";")};${joined}`, "-map", "[out]", "-fps_mode", "passthrough");
    args.push("-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1");
    const { stdout, stderr } = await run(tools.ffmpeg, args, uri, signal);

    // showinfo of chain i is filter 4i+2 of the graph (trim, scale, showinfo, setpts per chain)
    const infos: Array<Array<{ timeMs: number; width: number; height: number }>> = inputs.map(() => []);
    for (const line of stderr.split(/\r?\n/)) {
      const filter = /Parsed_showinfo_(\d+)/.exec(line)?.[1];
      const time = /pts_time:\s*([-\d.]+)/.exec(line)?.[1];
      const size = /\bs:(\d+)x(\d+)/.exec(line);
      if (filter === undefined || time === undefined) continue;
      infos[(Number(filter) - 2) / 4]?.push({ timeMs: Math.round(Number(time) * 1000) - startMs, width: Number(size?.[1]), height: Number(size?.[2]) });
    }
    const logged = infos.flat().reduce((sum, info) => sum + info.width * info.height * 3, 0);
    if (logged !== stdout.length) throw new FfmpegError(`FFmpeg logged ${logged} bytes of frames but wrote ${stdout.length} for ${uri} at ${inputs.map((r) => r.fromMs).join(", ")} ms`);
    let offset = 0;
    return infos.map((list) =>
      list.map((info) => {
        const bytes = info.width * info.height * 3;
        const frame = { ...info, data: new Uint8Array(stdout.subarray(offset, offset + bytes)) };
        offset += bytes;
        return frame;
      }),
    );
  };

  // DET-02: the first frame at or after the time. FFmpeg rounds a seek to the stream's timebase,
  // which in AVI is one frame, so it can start on the frame before (983 ms gives 966.7 ms at 30 fps)
  const atOrAfter = (frames: RgbFrame[], request: FrameRequest): RgbFrame[] =>
    frames.filter((f) => f.timeMs >= request.timeMs).slice(0, request.count);

  /**
   * The last frame, for a time after it starts and before the video ends; undefined for any other
   * time. An exact seek past the last frame's start decodes nothing, yet that frame is on screen
   * until the end: a variable frame rate DVR file's last frame can start before the scan's last
   * sample (duration minus the average frame length), and the container's duration includes audio.
   */
  const lastFrame = async (uri: string, request: FrameRequest, height: number, signal?: CancelSignal): Promise<RgbFrame | undefined> => {
    const { media, startMs } = await probeOnce(uri, signal);
    if (request.timeMs >= media.durationMs || request.timeMs < media.durationMs - LAST_FRAME_WINDOW_MS) return undefined;
    // the last packet's time, from packet timestamps only: nothing is decoded
    const { stdout } = await run(
      tools.ffprobe,
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "packet=pts_time",
        "-read_intervals", `${seconds(Math.max(0, media.durationMs - LAST_FRAME_WINDOW_MS) + startMs)}%`,
        "-of", "csv=p=0",
        uri,
      ],
      uri,
      signal,
    );
    const times = stdout.toString("utf8").split(/\r?\n/).map((line) => Number.parseFloat(line)).filter((t) => Number.isFinite(t));
    if (times.length === 0) return undefined;
    // down, so the seek lands on that frame and not past it
    const lastMs = Math.floor(Math.max(...times) * 1000) - startMs;
    if (lastMs > request.timeMs) return undefined;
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

  return {
    probe: async (uri, signal) => (await probeOnce(uri, signal)).media,

    frames: async (uri, request, signal) => {
      const [frames] = await framesAt(uri, [request], signal);
      return frames ?? [];
    },

    framesAt,

    keyframes: async (uri, fromMs, toMs, signal) => {
      const { startMs } = await probeOnce(uri, signal);
      const { stdout } = await run(
        tools.ffprobe,
        [
          "-v", "error",
          "-select_streams", "v:0",
          // packet flags say which packets are keyframes ("K"), without decoding anything;
          // -skip_frame nokey is ignored by some decoders
          "-show_entries", "packet=pts_time,flags",
          // the interval end is exclusive: read a second past it, and filter to toMs below (inclusive)
          "-read_intervals", `${seconds(fromMs + startMs)}%${seconds(toMs + startMs + 1_000)}`,
          "-of", "csv=p=0",
          uri,
        ],
        uri,
        signal,
      );
      return stdout
        .toString("utf8")
        .split(/\r?\n/)
        .filter((line) => line.split(",")[1]?.includes("K"))
        .map((line) => Number.parseFloat(line))
        .filter((s) => Number.isFinite(s))
        // up, not to the nearest: a keyframe at 595.50405 s read as 595504 ms makes "-ss 595.504" seek
        // to the keyframe before it (OUT-08); the epsilon keeps a whole millisecond where it is
        .map((s) => Math.max(0, Math.ceil(s * 1000 - 1e-6) - startMs))
        .filter((ms) => ms >= fromMs && ms <= toMs);
    },
  };
}

/** How close to the end a time must be for `lastFrame` to look for the last frame. */
const LAST_FRAME_WINDOW_MS = 2_000;

/** No FPV DVR recorded before this; earlier dates come from a clock that was never set (1970, 1904). */
const EARLIEST_RECORDING_MS = Date.UTC(1995, 0, 1);

/** LNK-06: the container's creation time, when it is a real date. */
function recordedAt(value: unknown): { recordedAt?: string } {
  if (typeof value !== "string") return {};
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms >= EARLIEST_RECORDING_MS ? { recordedAt: new Date(ms).toISOString() } : {};
}
