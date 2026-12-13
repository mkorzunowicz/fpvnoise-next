/**
 * The Cutter port with FFmpeg: stream copy, or re-encoded when asked (OUT-15), through a temporary
 * file that is probed before it is renamed into place (docs/specs/06-output.md, OUT-05…OUT-17;
 * docs/agents/media.md). Source videos are only ever read (OUT-10).
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CancelSignal, Cutter, EncodeOptions, OutputFile, OutputPart } from "@fpvnoise/core";
import { createEncoderFinder, videoArgs, videoFilter } from "./encoders.js";
import { createFrameSource, type FfmpegTools } from "./index.js";
import { FfmpegError, run, seconds } from "./run.js";

/** How far back to look for the keyframe before a part's start. */
const KEYFRAME_SEARCH_MS = 60_000;
/** How far a written file's duration may be from the plan: stream copy ends on a packet, not a frame. */
const DURATION_TOLERANCE_MS = 500;

const samePath = (a: string, b: string): boolean => {
  const norm = (p: string): string => (process.platform === "linux" ? path.resolve(p) : path.resolve(p).toLowerCase());
  return norm(a) === norm(b);
};

/** In a concat list, a path is quoted with single quotes; a quote inside becomes '\'' (media.md). */
const concatLine = (file: string): string => `file '${file.replaceAll("'", "'\\''")}'`;

export function createCutter(tools: FfmpegTools): Cutter {
  const source = createFrameSource(tools);
  const encoders = createEncoderFinder(tools);

  /** OUT-15, OUT-16: frame-accurate from the start (input seek, then decode), AAC audio, MP4; progress in ms of this part. */
  const encode = async (part: OutputPart, how: EncodeOptions, encoder: string, to: string, onMs: (ms: number) => void, signal?: CancelSignal): Promise<void> => {
    await run(
      tools.ffmpeg,
      [
        "-v", "error", "-nostdin", "-y",
        "-ss", seconds(part.startMs), "-i", part.source,
        "-t", seconds(part.endMs - part.startMs),
        "-map", "0:v:0", "-map", "0:a?",
        "-vf", videoFilter(how), ...videoArgs(encoder, how),
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", "-f", "mp4",
        "-progress", "pipe:1", "-stats_period", "0.25",
        to,
      ],
      part.source,
      signal,
      (chunk) => {
        for (const m of chunk.toString("utf8").matchAll(/out_time_us=(\d+)/g)) onMs(Math.round(Number(m[1]) / 1000));
      },
    );
  };

  /** OUT-08: the last keyframe at or before the start, so the file never starts on a broken picture. */
  const keyframeStart = async (part: OutputPart, signal?: CancelSignal): Promise<number> => {
    const keys = await source.keyframes(part.source, Math.max(0, part.startMs - KEYFRAME_SEARCH_MS), part.startMs, signal);
    return keys.filter((k) => k <= part.startMs).at(-1) ?? 0;
  };

  // tools/libav-build/verify.mjs runs a copy of the copy and concat arguments: change both together
  const copy = async (part: OutputPart, startMs: number, to: string, signal?: CancelSignal): Promise<void> => {
    await run(
      tools.ffmpeg,
      [
        "-v", "error", "-nostdin", "-y",
        "-ss", seconds(startMs), "-i", part.source,
        "-t", seconds(part.endMs - startMs),
        "-map", "0:v", "-map", "0:a?", "-c", "copy", "-avoid_negative_ts", "make_zero",
        to,
      ],
      part.source,
      signal,
    );
  };

  const probeDuration = async (file: string, signal?: CancelSignal): Promise<number> => {
    const { stdout } = await run(tools.ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], file, signal);
    return Math.round(Number.parseFloat(stdout.toString("utf8")) * 1000);
  };

  return {
    async write(file: OutputFile, options, signal) {
      const target = path.resolve(file.path);
      if (file.parts.length === 0) throw new FfmpegError(`${target}: an output file needs at least one part`);
      if (file.parts.some((p) => samePath(p.source, target))) {
        throw new FfmpegError(`${target} is one of its own source videos; sources are never written (OUT-10)`);
      }
      if (!options.overwrite && existsSync(target)) throw new FfmpegError(`${target} exists; not overwritten (OUT-05)`);
      if (signal?.aborted) throw new FfmpegError(`cutting ${target} was cancelled`);

      const how = options.encode;
      const encoder = how ? (await encoders(signal))[how.codec] : undefined;
      if (how && !encoder) throw new FfmpegError(`${target}: no ${how.codec.toUpperCase()} encoder works on this machine (OUT-15)`);

      await mkdir(path.dirname(target), { recursive: true });
      const ext = path.extname(target);
      // next to the target, so the final rename never crosses a drive
      const temp = path.join(path.dirname(target), `${path.basename(target, ext)}.fpvnoise-tmp-${randomBytes(4).toString("hex")}${ext}`);
      let work: string | null = null;
      try {
        // OUT-16: a re-encoded file starts where the segment does; a copy starts on a keyframe (OUT-08)
        const starts = how ? file.parts.map((p) => p.startMs) : await Promise.all(file.parts.map((p) => keyframeStart(p, signal)));
        const expectedMs = file.parts.reduce((sum, p, i) => sum + p.endMs - (starts[i] as number), 0);
        const totalMs = file.parts.reduce((sum, p) => sum + p.endMs - p.startMs, 0);
        let doneMs = 0;
        let reported = -1;
        const report = (ms: number): void => {
          if (ms <= reported) return;
          reported = ms;
          options.onProgress?.({ file, doneMs: ms, totalMs });
        };
        const write = async (part: OutputPart, start: number, to: string): Promise<void> => {
          const lengthMs = part.endMs - part.startMs;
          if (how && encoder) await encode(part, how, encoder, to, (ms) => report(doneMs + Math.min(ms, lengthMs)), signal);
          else await copy(part, start, to, signal);
          doneMs += lengthMs;
          report(doneMs);
        };

        if (file.parts.length === 1) {
          await write(file.parts[0] as OutputPart, starts[0] as number, temp);
        } else {
          // OUT-11: pieces and the concat list live in a fresh OS temp folder, always removed
          work = await mkdtemp(path.join(tmpdir(), "fpvnoise-concat-"));
          const pieces: string[] = [];
          for (const [i, part] of file.parts.entries()) {
            const piece = path.join(work, `${i}${ext}`);
            await write(part, starts[i] as number, piece);
            pieces.push(piece);
          }
          const list = path.join(work, "list.txt");
          await writeFile(list, pieces.map(concatLine).join("\n") + "\n");
          await run(tools.ffmpeg, ["-v", "error", "-nostdin", "-y", "-f", "concat", "-safe", "0", "-i", list, "-map", "0", "-c", "copy", temp], target, signal);
        }

        // OUT-09: rename only a file whose length is what the plan asked for
        const gotMs = await probeDuration(temp, signal);
        if (Math.abs(gotMs - expectedMs) > DURATION_TOLERANCE_MS) {
          throw new FfmpegError(`${target}: wrote ${gotMs} ms but planned ${expectedMs} ms; wrong duration, nothing kept`);
        }
        if (signal?.aborted) throw new FfmpegError(`cutting ${target} was cancelled`);
        await rename(temp, target);
        return { path: target, sizeBytes: (await stat(target)).size, durationMs: gotMs };
      } catch (e) {
        await rm(temp, { force: true });
        if (signal?.aborted) throw new FfmpegError(`cutting ${target} was cancelled`);
        throw e;
      } finally {
        if (work) await rm(work, { recursive: true, force: true });
      }
    },
    encoders: (signal) => encoders(signal),
  };
}
