/**
 * What we ask FFmpeg and ffprobe, and how we read their answers, without running them: the desktop
 * runs these as child processes (index.ts, cutter.ts), the web through our libav.js build
 * (apps/web, tools/libav-build). One copy, so both find the same frame times, keyframes and cuts.
 * No Node imports here: it is published as `@fpvnoise/ffmpeg/recipes` for the browser too.
 */
import type { FrameRequest, MediaInfo, RgbFrame } from "@fpvnoise/core";

export class FfmpegError extends Error {
  override name = "FfmpegError";
}

/** Milliseconds as FFmpeg's seconds, to the millisecond (OUT-07). */
export const seconds = (ms: number): string => (ms / 1000).toFixed(3);

export interface Probed {
  media: MediaInfo;
  /** The container's start time: frame times are counted from it. */
  startMs: number;
}

/** ffprobe arguments for `parseProbe`: the first video stream and the container, as JSON. */
export const probeArgs = (uri: string): string[] => [
  "-v", "error",
  "-select_streams", "v:0",
  "-show_entries", "stream=codec_name,width,height,avg_frame_rate,r_frame_rate:format=duration,format_name,start_time:format_tags=creation_time",
  "-of", "json",
  uri,
];

export function parseProbe(json: string, uri: string): Probed {
  const data = asRecord(JSON.parse(json) as unknown);
  const stream = asRecord((data["streams"] as unknown[] | undefined)?.[0]);
  const format = asRecord(data["format"]);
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
}

/** ffprobe arguments for `parseKeyframes`: packet times and flags from `fromMs` to a second past `toMs`. */
export const keyframeArgs = (uri: string, fromMs: number, toMs: number, startMs: number): string[] => [
  "-v", "error",
  "-select_streams", "v:0",
  // packet flags say which packets are keyframes ("K"), without decoding anything;
  // -skip_frame nokey is ignored by some decoders
  "-show_entries", "packet=pts_time,flags",
  // the interval end is exclusive: read a second past it, and filter to toMs below (inclusive)
  "-read_intervals", `${seconds(fromMs + startMs)}%${seconds(toMs + startMs + 1_000)}`,
  "-of", "csv=p=0",
  uri,
];

/** Keyframe times in [fromMs, toMs], OUT-08. */
export function parseKeyframes(csv: string, fromMs: number, toMs: number, startMs: number): number[] {
  return csv
    .split(/\r?\n/)
    .filter((line) => line.split(",")[1]?.includes("K"))
    .map((line) => Number.parseFloat(line))
    .filter((s) => Number.isFinite(s))
    // up, not to the nearest: a keyframe at 595.50405 s read as 595504 ms makes "-ss 595.504" seek
    // to the keyframe before it (OUT-08); the epsilon keeps a whole millisecond where it is
    .map((s) => Math.max(0, Math.ceil(s * 1000 - 1e-6) - startMs))
    .filter((ms) => ms >= fromMs && ms <= toMs);
}

/** How close to the end a time must be for the last frame to stand in for it. */
export const LAST_FRAME_WINDOW_MS = 2_000;

/**
 * Whether `request` may get the video's last frame: a time after the last frame starts but before
 * the video ends. An exact seek past the last frame's start decodes nothing, yet that frame is on
 * screen until the end: a variable frame rate DVR file's last frame can start before the scan's
 * last sample (duration minus the average frame length), and the container's duration includes audio.
 */
export const inLastFrameWindow = (request: FrameRequest, media: MediaInfo): boolean =>
  request.timeMs < media.durationMs && request.timeMs >= media.durationMs - LAST_FRAME_WINDOW_MS;

/** Where the last frame is looked for: the last LAST_FRAME_WINDOW_MS of the video (ms from its start). */
export const lastFrameWindowStartMs = (media: MediaInfo): number => Math.max(0, media.durationMs - LAST_FRAME_WINDOW_MS);

/** ffprobe arguments for `parseLastPacketMs`: packet times over the last two seconds, nothing decoded. */
export const lastPacketArgs = (uri: string, media: MediaInfo, startMs: number): string[] => [
  "-v", "error",
  "-select_streams", "v:0",
  "-show_entries", "packet=pts_time",
  "-read_intervals", `${seconds(lastFrameWindowStartMs(media) + startMs)}%`,
  "-of", "csv=p=0",
  uri,
];

/** The last packet's time, rounded down so a seek lands on that frame and not past it; null without packets. */
export function parseLastPacketMs(csv: string, startMs: number): number | null {
  const times = csv.split(/\r?\n/).map((line) => Number.parseFloat(line)).filter((t) => Number.isFinite(t));
  if (times.length === 0) return null;
  return Math.floor(Math.max(...times) * 1000) - startMs;
}

/**
 * DET-02: the first `count` frames at or after the time. A seek is rounded to the stream's
 * timebase, which in AVI is one frame, so decoding can start on the frame before (983 ms gives
 * 966.7 ms at 30 fps).
 */
export const atOrAfter = (frames: RgbFrame[], request: FrameRequest): RgbFrame[] =>
  frames.filter((f) => f.timeMs >= request.timeMs).slice(0, request.count);

// ---- cutting (OUT-05…OUT-11) ----------------------------------------------------------------------

/** How far back to look for the keyframe before a part's start. */
export const KEYFRAME_SEARCH_MS = 60_000;
/** How far a written file's duration may be from the plan: stream copy ends on a packet, not a frame. */
export const DURATION_TOLERANCE_MS = 500;

/** OUT-08: the last keyframe at or before the start, so the file never starts on a broken picture. */
export const keyframeStart = (keyframes: readonly number[], startMs: number): number => keyframes.filter((k) => k <= startMs).at(-1) ?? 0;

// tools/libav-build/verify.mjs runs a copy of the copy and concat arguments: change both together
/**
 * For a piece of a join: the concat demuxer does not rescale a later file's times into the first
 * one's time base, so MP4 pieces get one video time base (one camera writes 1/125000 and 1/12500).
 */
export const pieceArgs = (to: string): string[] => (/\.(mp4|m4v|mov)$/i.test(to) ? ["-video_track_timescale", "90000"] : []);

/** FFmpeg arguments for one stream-copied part, from a keyframe at `startMs`; `piece` when it is joined after. */
export const copyArgs = (source: string, startMs: number, endMs: number, to: string, piece = false): string[] => [
  "-v", "error", "-nostdin", "-y",
  "-ss", seconds(startMs), "-i", source,
  "-t", seconds(endMs - startMs),
  "-map", "0:v", "-map", "0:a?", "-c", "copy", "-avoid_negative_ts", "make_zero",
  ...(piece ? pieceArgs(to) : []),
  to,
];

/** In a concat list, a path is quoted with single quotes; a quote inside becomes '\'' (media.md). */
export const concatList = (pieces: readonly string[]): string => pieces.map((file) => `file '${file.replaceAll("'", "'\\''")}'`).join("\n") + "\n";

/** FFmpeg arguments joining the pieces a concat list names into one file, by stream copy. */
export const concatArgs = (list: string, to: string): string[] => ["-v", "error", "-nostdin", "-y", "-f", "concat", "-safe", "0", "-i", list, "-map", "0", "-c", "copy", to];

/** ffprobe arguments for `parseDuration`. */
export const durationArgs = (file: string): string[] => ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file];

export const parseDuration = (csv: string): number => Math.round(Number.parseFloat(csv) * 1000);

/** OUT-09: a written file is kept only when its length is what the plan asked for. */
export function checkDuration(target: string, gotMs: number, expectedMs: number): void {
  if (Math.abs(gotMs - expectedMs) > DURATION_TOLERANCE_MS) {
    throw new FfmpegError(`${target}: wrote ${gotMs} ms but planned ${expectedMs} ms; wrong duration, nothing kept`);
  }
}

// ---- helpers ---------------------------------------------------------------------------------------

function parseRate(rate: unknown): number {
  if (typeof rate !== "string") return 0;
  const [num, den] = rate.split("/").map(Number);
  if (!num || !den) return 0;
  return num / den;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** No FPV DVR recorded before this; earlier dates come from a clock that was never set (1970, 1904). */
const EARLIEST_RECORDING_MS = Date.UTC(1995, 0, 1);

/** LNK-06: the container's creation time, when it is a real date. */
function recordedAt(value: unknown): { recordedAt?: string } {
  if (typeof value !== "string") return {};
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms >= EARLIEST_RECORDING_MS ? { recordedAt: new Date(ms).toISOString() } : {};
}
export { createFrameSourceOn, type DecodeInput, type FfmpegBackend } from "./frames.js";
