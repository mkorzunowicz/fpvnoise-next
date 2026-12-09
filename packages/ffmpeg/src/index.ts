/**
 * FFmpeg-backed adapters for Node (CLI, desktop, dataset tools). FFmpeg always runs as a separate
 * process with an argument array (ADR 0004, docs/agents/media.md). Spec: 10-platform-adapters.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import type { CancelSignal, FrameRequest, FrameSource, MediaInfo, RgbFrame } from "@fpvnoise/core";

export interface FfmpegTools {
  ffmpeg: string;
  ffprobe: string;
}

/** The ffmpeg and ffprobe executables in `dir`. */
export function ffmpegTools(dir: string): FfmpegTools {
  const exe = process.platform === "win32" ? ".exe" : "";
  return { ffmpeg: path.join(dir, `ffmpeg${exe}`), ffprobe: path.join(dir, `ffprobe${exe}`) };
}

export class FfmpegError extends Error {
  override name = "FfmpegError";
}

interface RunResult {
  stdout: Buffer;
  stderr: string;
}

function run(bin: string, args: string[], uri: string, signal?: CancelSignal): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new FfmpegError(`${path.basename(bin)} cancelled for ${uri}`));
      return;
    }
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const onAbort = (): void => {
      child.kill();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    // read both pipes at once: a full stderr pipe would block FFmpeg forever
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (e) => {
      signal?.removeEventListener("abort", onAbort);
      reject(new FfmpegError(`could not start ${bin} for ${uri}: ${e.message}`));
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      const stderr = Buffer.concat(err).toString("utf8");
      if (signal?.aborted) {
        reject(new FfmpegError(`${path.basename(bin)} cancelled for ${uri}`));
      } else if (code !== 0) {
        const last = stderr.trim().split(/\r?\n/).at(-1) ?? "";
        reject(new FfmpegError(`${path.basename(bin)} failed for ${uri} (exit ${code}): ${last}`));
      } else {
        resolve({ stdout: Buffer.concat(out), stderr });
      }
    });
  });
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

const seconds = (ms: number): string => (ms / 1000).toFixed(3);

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
        "-show_entries", "stream=codec_name,width,height,avg_frame_rate,r_frame_rate:format=duration,format_name,start_time",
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
      },
      startMs: Math.round((Number(format["start_time"]) || 0) * 1000),
    };
  };

  return {
    probe: async (uri, signal) => (await probeOnce(uri, signal)).media,

    frames: async (uri: string, request: FrameRequest, signal?: CancelSignal): Promise<RgbFrame[]> => {
      const { startMs } = await probeOnce(uri, signal);
      // -ss before -i seeks fast, then decodes up to the exact frame; -copyts keeps real timestamps
      const { stdout, stderr } = await run(
        tools.ffmpeg,
        [
          "-hide_banner", "-nostdin", "-loglevel", "info",
          "-copyts", "-ss", seconds(request.timeMs + startMs), "-i", uri,
          "-frames:v", String(request.count),
          "-vf", `scale=-2:${request.height}:flags=area,showinfo`,
          "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
        ],
        uri,
        signal,
      );
      const infos = stderr
        .split(/\r?\n/)
        .filter((line) => line.includes("Parsed_showinfo") && line.includes("pts_time:"))
        .map((line) => {
          const time = /pts_time:\s*([-\d.]+)/.exec(line)?.[1];
          const size = /\bs:(\d+)x(\d+)/.exec(line);
          return { timeMs: Math.round(Number(time) * 1000) - startMs, width: Number(size?.[1]), height: Number(size?.[2]) };
        });
      const frames: RgbFrame[] = [];
      let offset = 0;
      for (const info of infos) {
        const bytes = info.width * info.height * 3;
        if (!bytes || offset + bytes > stdout.length) break;
        frames.push({ ...info, data: new Uint8Array(stdout.subarray(offset, offset + bytes)) });
        offset += bytes;
      }
      if (frames.length === 0) throw new FfmpegError(`no frame at ${request.timeMs} ms in ${uri}`);
      return frames;
    },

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
          "-read_intervals", `${seconds(fromMs + startMs)}%${seconds(toMs + startMs)}`,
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
        .map((s) => Math.round(s * 1000) - startMs)
        .filter((ms) => ms >= fromMs && ms <= toMs);
    },
  };
}
