/**
 * The dense pre-label pass: one FFmpeg process decodes the whole video once and emits a frame pair
 * every `stepMs`; stage 1 features and the heuristic verdict are computed as each pair arrives.
 * Frames are streamed, never buffered whole: ten minutes at 480 px would be about 2 GB.
 */
import { spawn } from "node:child_process";
import { frameFeatures, heuristicVerdict, type FrameFeatures, type MediaInfo, type RgbFrame } from "@fpvnoise/core";
import type { FfmpegTools } from "@fpvnoise/ffmpeg";

export interface DensePair {
  /** Time of the first frame, in ms from the start of the video, rounded down so `-ss` finds this frame. */
  readonly timeMs: number;
  readonly features: FrameFeatures;
  readonly label: ReturnType<typeof heuristicVerdict>["label"];
  readonly pNoise: number;
}

/** Even width for `height` rows, keeping the stored aspect, like FFmpeg's `scale=-2:height`. */
export function widthAt(media: Pick<MediaInfo, "width" | "height">, height: number): number {
  return 2 * Math.round((media.width * height) / media.height / 2);
}

export function densePass(
  tools: FfmpegTools,
  uri: string,
  media: MediaInfo,
  options: { stepMs: number; height: number; signal?: AbortSignal },
): Promise<DensePair[]> {
  const every = Math.max(2, Math.round((media.fps * options.stepMs) / 1000));
  const height = options.height;
  const width = widthAt(media, height);
  const frameBytes = width * height * 3;

  return new Promise((resolve, reject) => {
    const child = spawn(
      tools.ffmpeg,
      [
        "-hide_banner", "-nostdin", "-loglevel", "info",
        "-i", uri,
        "-an", "-sn", "-dn",
        // frames n and n+1 of every `every`: the pair stage 1 needs for temporal correlation
        "-vf", `select='lt(mod(n\\,${every})\\,2)',scale=${width}:${height}:flags=area,showinfo`,
        "-fps_mode", "passthrough",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    const onAbort = (): void => {
      child.kill();
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const times: number[] = [];
    const frames: RgbFrame[] = [];
    const pairs: DensePair[] = [];
    let current = new Uint8Array(frameBytes);
    let filled = 0;
    let stderrTail = "";
    let partialLine = "";

    const drain = (): void => {
      // a frame is complete once both its pixels (stdout) and its timestamp (stderr) have arrived
      while (frames.length >= 2 && times.length >= 2) {
        const a = frames.shift() as RgbFrame;
        const b = frames.shift() as RgbFrame;
        const ta = times.shift() as number;
        const tb = times.shift() as number;
        const fa = { ...a, timeMs: ta };
        const fb = { ...b, timeMs: tb };
        const features = frameFeatures(fa, fb);
        const verdict = heuristicVerdict(features);
        pairs.push({ timeMs: ta, features, label: verdict.label, pNoise: verdict.pNoise });
      }
    };

    child.stdout.on("data", (chunk: Buffer) => {
      let offset = 0;
      while (offset < chunk.length) {
        const take = Math.min(frameBytes - filled, chunk.length - offset);
        current.set(chunk.subarray(offset, offset + take), filled);
        filled += take;
        offset += take;
        if (filled === frameBytes) {
          frames.push({ timeMs: 0, width, height, data: current });
          current = new Uint8Array(frameBytes);
          filled = 0;
        }
      }
      drain();
    });

    child.stderr.on("data", (chunk: Buffer) => {
      const text = partialLine + chunk.toString("utf8");
      const lines = text.split(/\r?\n/);
      partialLine = lines.pop() ?? "";
      for (const line of lines) {
        const time = line.includes("Parsed_showinfo") ? /pts_time:\s*([-\d.]+)/.exec(line)?.[1] : undefined;
        if (time !== undefined) times.push(Math.max(0, Math.floor(Number(time) * 1000)));
        else stderrTail = line;
      }
      drain();
    });

    child.on("error", (e) => {
      options.signal?.removeEventListener("abort", onAbort);
      reject(new Error(`could not start ffmpeg for ${uri}: ${e.message}`));
    });
    child.on("close", (code) => {
      options.signal?.removeEventListener("abort", onAbort);
      drain();
      if (options.signal?.aborted) reject(new Error(`dense pass cancelled for ${uri}`));
      else if (code !== 0) reject(new Error(`ffmpeg failed for ${uri} (exit ${code}): ${stderrTail}`));
      else resolve(pairs);
    });
  });
}
