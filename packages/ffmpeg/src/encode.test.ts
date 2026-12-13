import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CutProgress } from "@fpvnoise/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { videoArgs, videoFilter } from "./encoders.js";
import { createCutter, ffmpegTools } from "./index.js";
import { testFfmpegDir } from "./testFfmpeg.js";

const tools = ffmpegTools(testFfmpegDir());
const W = 320; // hardware encoders refuse very small frames
const H = 240;

let dir: string;
/** 25 fps, 2 s, luma 20 + 4n (n = frame number), a keyframe every 25 frames. */
let flight: string;
/** A DVR-like file: MJPEG (full range) in AVI with PCM audio, 30 fps, 2 s. */
let dvr: string;

function make(args: string[]): void {
  const made = spawnSync(tools.ffmpeg, ["-v", "error", "-y", ...args]);
  if (made.status !== 0) throw new Error(`could not make a fixture: ${made.stderr}`);
}

/** Mean luma of every frame, from a plain decode of the Y plane. */
function lumas(file: string, w: number, h: number): number[] {
  const out = spawnSync(tools.ffmpeg, ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "yuv420p", "pipe:1"], { maxBuffer: 1 << 28 });
  const plane = w * h;
  const size = plane * 1.5;
  return Array.from({ length: out.stdout.length / size }, (_, i) => {
    let sum = 0;
    for (let k = i * size; k < i * size + plane; k++) sum += out.stdout[k] as number;
    return Math.round(sum / plane);
  });
}
const frameOf = (luma: number): number => Math.round((luma - 20) / 4);

function streams(file: string): { codec_type: string; codec_name: string; width?: number; height?: number }[] {
  const r = spawnSync(tools.ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height", "-of", "json", file]);
  return (JSON.parse(r.stdout.toString("utf8")) as { streams: never[] }).streams;
}

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "fpvnoise-encode-"));
  flight = path.join(dir, "ORQA0001.mp4");
  make(["-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=25:d=2,geq=lum='20+N*4':cb=128:cr=128`, "-c:v", "mpeg4", "-q:v", "1", "-g", "25", "-sc_threshold", "1000000000", flight]);
  dvr = path.join(dir, "PICT0047.AVI");
  make(["-f", "lavfi", "-i", `testsrc2=s=${W}x${H}:r=30:d=2`, "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "mjpeg", "-q:v", "3", "-pix_fmt", "yuvj422p", "-c:a", "pcm_s16le", dvr]);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const out = (name: string): string => path.join(dir, "split", name);
const leftovers = (): string[] => (existsSync(path.join(dir, "split")) ? readdirSync(path.join(dir, "split")) : []).filter((n) => n.includes("fpvnoise-tmp"));

describe("FFmpeg cutter, re-encoding (OUT-15…OUT-17)", () => {
  it("OUT-15: finds a working encoder for H.264 and AV1 by trying it, and remembers the answer", async () => {
    const cutter = createCutter(tools);
    const found = await cutter.encoders();
    expect(found.h264).toMatch(/^(h264_\w+|libopenh264)$/);
    expect(found.av1).toMatch(/^(av1_\w+|libsvtav1)$/);
    if (found.hevc !== undefined) expect(found.hevc).toMatch(/^hevc_\w+$/);
    expect(await cutter.encoders()).toBe(found);
  });

  // machines without a GPU encoder use these, so they run here too, whatever this machine picks
  it.each([["h264", "libopenh264"], ["av1", "libsvtav1"]] as const)("OUT-15: the software fallback for %s (%s) takes the cutter's flags", (codec, encoder) => {
    const encode = { codec, maxHeight: 120, videoKbps: 1_000 };
    const target = path.join(dir, `fallback-${encoder}.mp4`);
    const r = spawnSync(tools.ffmpeg, ["-v", "error", "-y", "-i", dvr, "-vf", videoFilter(encode), ...videoArgs(encoder, encode), "-an", target]);
    expect(r.status, r.stderr.toString("utf8")).toBe(0);
    expect(streams(target)).toEqual([expect.objectContaining({ codec_name: codec, height: 120 })]);
  });

  it("OUT-16: starts exactly at the segment start, not at the keyframe before it, scaled down to the height asked for", async () => {
    const target = out("exact.mp4");
    // 480 ms is frame 12; the keyframe before it is frame 0. The end, 1480 ms, is frame 37 (not kept).
    const result = await createCutter(tools).write(
      { path: target, parts: [{ source: flight, startMs: 480, endMs: 1_480 }] },
      { overwrite: false, encode: { codec: "h264", maxHeight: 120, videoKbps: 2_000 } },
    );
    expect(streams(target)).toEqual([expect.objectContaining({ codec_type: "video", codec_name: "h264", width: 160, height: 120 })]);
    const frames = lumas(target, 160, 120).map(frameOf);
    expect(frames[0]).toBe(12);
    expect(frames.at(-1)).toBe(36);
    expect(Math.abs(result.durationMs - 1_000)).toBeLessThanOrEqual(40);
    expect(leftovers()).toEqual([]);
  });

  it("OUT-15: turns a DVR's MJPEG AVI into AV1 with AAC audio in MP4, keeping its size when no height is asked for", async () => {
    const target = out("PICT0047_1.mp4");
    const result = await createCutter(tools).write(
      { path: target, parts: [{ source: dvr, startMs: 500, endMs: 1_500 }] },
      { overwrite: false, encode: { codec: "av1", videoKbps: 1_000 } },
    );
    expect(streams(target)).toEqual([
      expect.objectContaining({ codec_type: "video", codec_name: "av1", width: W, height: H }),
      expect.objectContaining({ codec_type: "audio", codec_name: "aac" }),
    ]);
    expect(Math.abs(result.durationMs - 1_000)).toBeLessThanOrEqual(60);
  });

  it("OUT-15, OUT-17: joins re-encoded parts in order and reports progress within the file up to its end", async () => {
    const target = out("joined.mp4");
    const seen: CutProgress[] = [];
    const result = await createCutter(tools).write(
      { path: target, parts: [{ source: flight, startMs: 0, endMs: 400 }, { source: flight, startMs: 1_080, endMs: 1_480 }] },
      { overwrite: false, encode: { codec: "h264", videoKbps: 2_000 }, onProgress: (p) => seen.push(p) },
    );
    expect(lumas(target, W, H).map(frameOf)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36]);
    expect(Math.abs(result.durationMs - 800)).toBeLessThanOrEqual(40);
    const done = seen.map((p) => p.doneMs);
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect(done.at(-1)).toBe(800);
    expect(seen.every((p) => p.totalMs === 800)).toBe(true);
  });

  // aborted before the first FFmpeg run: a short fixture encodes too fast to cancel mid-file reliably
  it("OUT-17: a cancelled re-encode leaves nothing behind", async () => {
    const controller = new AbortController();
    const target = out("cancelled.mp4");
    const cutting = createCutter(tools).write(
      { path: target, parts: [{ source: flight, startMs: 0, endMs: 2_000 }] },
      { overwrite: false, encode: { codec: "av1", videoKbps: 1_000 }, onProgress: () => controller.abort() },
      controller.signal,
    );
    controller.abort();
    await expect(cutting).rejects.toThrow(/cancel/);
    expect(existsSync(target)).toBe(false);
    expect(leftovers()).toEqual([]);
  });
});
