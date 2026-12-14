import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCutter, ffmpegTools } from "./index.js";
import { testFfmpegDir } from "./testFfmpeg.js";

const tools = ffmpegTools(testFfmpegDir());
const FPS = 25;
const W = 64;
const H = 48;

let dir: string;
/** Two sources: frame n of each has luma 20 + 2n (first) and 120 + 2n (second); a keyframe every 10 frames. */
let first: string;
let second: string;
/** 30 fps, luma 20 + 2n, a keyframe every 10 frames: keyframes fall between whole milliseconds (333.33 ms). */
let thirty: string;

function make(file: string, base: number, frames: number, fps = FPS, extra: string[] = []): void {
  const made = spawnSync(tools.ffmpeg, [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=${fps}:d=${frames / fps},geq=lum='${base}+N*2':cb=128:cr=128`,
    "-c:v", "mpeg4", "-q:v", "1", "-g", "10", "-sc_threshold", "1000000000",
    ...extra,
    file,
  ]);
  if (made.status !== 0) throw new Error(`could not make ${file}: ${made.stderr}`);
}

/** Mean luma of every frame, from a plain decode. The Y plane of yuv420p as stored: "gray" would rescale it to full range. */
function lumas(file: string): number[] {
  const out = spawnSync(tools.ffmpeg, ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "yuv420p", "pipe:1"], { maxBuffer: 1 << 26 });
  const plane = W * H;
  const size = plane * 1.5;
  return Array.from({ length: out.stdout.length / size }, (_, i) => {
    let sum = 0;
    for (let k = i * size; k < i * size + plane; k++) sum += out.stdout[k] as number;
    return Math.round(sum / plane);
  });
}

/** Frame number in a source from its luma (each step is 2). */
const frameOf = (luma: number, base: number): number => Math.round((luma - base) / 2);

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "fpvnoise-cutter-"));
  first = path.join(dir, "it's ORQA0001.mp4");
  second = path.join(dir, "it's ORQA0002.mp4");
  make(first, 20, 50);
  make(second, 120, 40);
  thirty = path.join(dir, "PICT0320.mp4");
  make(thirty, 20, 60, 30);
  // as a Runcam's PICT0374 (1/125000) and PICT0375 (1/12500): one camera, two MP4 time bases
  fine = path.join(dir, "PICT0374.mp4");
  coarse = path.join(dir, "PICT0375.mp4");
  make(fine, 20, 50, FPS, ["-video_track_timescale", "125000"]);
  make(coarse, 120, 40, FPS, ["-video_track_timescale", "12500"]);
});
let fine: string;
let coarse: string;

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const out = (name: string): string => path.join(dir, "split", name);
const leftovers = (): string[] => (existsSync(path.join(dir, "split")) ? readdirSync(path.join(dir, "split")) : []).filter((n) => n.includes("fpvnoise-tmp"));

describe("FFmpeg cutter", () => {
  it("OUT-08: cuts one part by stream copy, starting on the keyframe before the start and ending at the end", async () => {
    const target = out("one.mp4");
    // 0.5 s is frame 12.5; the keyframe before it is frame 10 (0.4 s). The end, 1.2 s, is frame 30.
    const result = await createCutter(tools).write({ path: target, parts: [{ source: first, startMs: 500, endMs: 1_200 }] }, { overwrite: false });

    const frames = lumas(target).map((l) => frameOf(l, 20));
    expect(frames[0]).toBe(10);
    expect(frames.at(-1)).toBe(29);
    expect(result).toMatchObject({ path: target, durationMs: 800 });
    expect(result.sizeBytes).toBe(statSync(target).size);
  });

  it("OUT-08: starts on the keyframe before the start when keyframes fall between milliseconds", async () => {
    // 500 ms is frame 15; the keyframe before it is frame 10 at 333.33 ms. Seeking to 333 ms would
    // land before it and start on frame 0 instead.
    const target = out("thirty.mp4");
    await createCutter(tools).write({ path: target, parts: [{ source: thirty, startMs: 500, endMs: 1_000 }] }, { overwrite: false });
    expect(lumas(target).map((l) => frameOf(l, 20))[0]).toBe(10);
  });

  it("LNK-07: joins parts from two videos into one file", async () => {
    const target = out("joined.mp4");
    await createCutter(tools).write(
      { path: target, parts: [{ source: first, startMs: 1_600, endMs: 2_000 }, { source: second, startMs: 0, endMs: 800 }] },
      { overwrite: false },
    );
    const l = lumas(target);
    expect(l.filter((v) => v < 120).map((v) => frameOf(v, 20))).toEqual([40, 41, 42, 43, 44, 45, 46, 47, 48, 49]);
    expect(l.filter((v) => v >= 120).map((v) => frameOf(v, 120))).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith("fpvnoise-concat-"))).toEqual([]);
  });

  it("LNK-07: joins videos whose MP4 time bases differ, keeping every frame at its time", async () => {
    // FFmpeg's concat demuxer does not rescale a second file's times: they came out ten times too
    // small, and the whole second part was squeezed into the last moment of the first
    const target = out("runcam.mp4");
    const result = await createCutter(tools).write(
      { path: target, parts: [{ source: fine, startMs: 1_600, endMs: 2_000 }, { source: coarse, startMs: 0, endMs: 800 }] },
      { overwrite: false },
    );
    expect(result.durationMs).toBe(1_200);
    const l = lumas(target);
    expect(l.filter((v) => v < 120).map((v) => frameOf(v, 20))).toEqual([40, 41, 42, 43, 44, 45, 46, 47, 48, 49]);
    expect(l.filter((v) => v >= 120).map((v) => frameOf(v, 120))).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it("OUT-05: never overwrites an existing file unless asked to", async () => {
    const target = out("exists.mp4");
    writeFileSync(target, "keep me");
    const cutter = createCutter(tools);
    const file = { path: target, parts: [{ source: first, startMs: 0, endMs: 400 }] };

    await expect(cutter.write(file, { overwrite: false })).rejects.toThrow(/exists/);
    expect(statSync(target).size).toBe(7);
    await cutter.write(file, { overwrite: true });
    expect(lumas(target)).toHaveLength(10);
  });

  it("OUT-10: refuses to write over a source video", async () => {
    const before = statSync(first);
    await expect(createCutter(tools).write({ path: first, parts: [{ source: first, startMs: 0, endMs: 400 }] }, { overwrite: true }))
      .rejects.toThrow(/source/);
    expect(statSync(first).mtimeMs).toBe(before.mtimeMs);
  });

  it("OUT-09: leaves nothing behind when the result is not what was planned", async () => {
    const target = out("past-the-end.mp4");
    await expect(createCutter(tools).write({ path: target, parts: [{ source: first, startMs: 0, endMs: 9_000 }] }, { overwrite: false }))
      .rejects.toThrow(/duration/);
    expect(existsSync(target)).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it("OUT-12: a cancelled cut leaves nothing behind", async () => {
    const controller = new AbortController();
    controller.abort();
    const target = out("cancelled.mp4");
    await expect(createCutter(tools).write({ path: target, parts: [{ source: first, startMs: 0, endMs: 400 }] }, { overwrite: false }, controller.signal))
      .rejects.toThrow(/cancel/);
    expect(existsSync(target)).toBe(false);
    expect(leftovers()).toEqual([]);
  });
});
