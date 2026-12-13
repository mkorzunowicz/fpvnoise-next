/**
 * Preview copies for videos the player cannot play (APP-02): VP9 in WebM, which Chromium plays and
 * the LGPL build can encode (libvpx, BSD; ADR 0004). Playback only: scans and saves use the original.
 */
import { randomBytes } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { CancelSignal } from "@fpvnoise/core";
import { createFrameSource, type FfmpegTools } from "./index.js";
import { FfmpegError, run } from "./run.js";

export const PREVIEW_HEIGHT = 480;
const DURATION_TOLERANCE_MS = 500;

export interface PreviewOptions {
  /** Videos taller than this are scaled down; smaller ones keep their size. */
  height?: number;
  onProgress?: (p: { doneMs: number; durationMs: number }) => void;
  signal?: CancelSignal;
}

export interface Previewer {
  /** Writes `dest` through a temporary file next to it, renamed only once its length checks out. */
  make(source: string, dest: string, options?: PreviewOptions): Promise<void>;
}

export function createPreviewer(tools: FfmpegTools): Previewer {
  const frames = createFrameSource(tools);
  return {
    async make(source, dest, options = {}) {
      const { signal, onProgress } = options;
      const height = options.height ?? PREVIEW_HEIGHT;
      if (path.resolve(source).toLowerCase() === path.resolve(dest).toLowerCase()) {
        throw new FfmpegError(`${dest} is the original video; a preview never replaces it`);
      }
      if (signal?.aborted) throw new FfmpegError(`preview of ${source} cancelled`);
      const { durationMs } = await frames.probe(source, signal);

      await mkdir(path.dirname(dest), { recursive: true });
      const temp = path.join(path.dirname(dest), `${path.basename(dest, ".webm")}.fpvnoise-tmp-${randomBytes(4).toString("hex")}.webm`);
      let reported = 0;
      const report = (doneMs: number): void => {
        const clamped = Math.min(durationMs, Math.max(reported, doneMs));
        if (clamped === reported && clamped !== 0) return;
        reported = clamped;
        onProgress?.({ doneMs: clamped, durationMs });
      };
      try {
        await run(
          tools.ffmpeg,
          [
            "-v", "error", "-nostdin", "-y", "-i", source,
            "-map", "0:v:0", "-an", "-sn",
            // even width for the encoder; never scale up. DVR MJPEG is full-range and often 4:2:2,
            // which Chromium fails to decode mid-stream as VP9: convert to limited-range 4:2:0
            "-vf", `scale=-2:'min(${height},ih)':flags=bilinear:out_range=tv,format=yuv420p`,
            "-color_range", "tv",
            "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1", "-b:v", "1500k",
            "-progress", "pipe:1", "-f", "webm", temp,
          ],
          source,
          signal,
          (chunk) => {
            for (const m of chunk.toString("utf8").matchAll(/out_time_us=(\d+)/g)) report(Math.round(Number(m[1]) / 1000));
          },
        );
        const got = (await frames.probe(temp, signal)).durationMs;
        if (Math.abs(got - durationMs) > DURATION_TOLERANCE_MS) {
          throw new FfmpegError(`preview of ${source} is ${got} ms long but the video is ${durationMs} ms; not kept`);
        }
        await rename(temp, dest);
        report(durationMs);
      } catch (e) {
        await rm(temp, { force: true });
        throw e;
      }
    },
  };
}
