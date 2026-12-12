import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPreviewer, ffmpegTools } from "./index.js";
import { testFfmpegDir } from "./testFfmpeg.js";

const tools = ffmpegTools(testFfmpegDir());
let dir: string;
let source: string;

function probe(file: string): { codec: string; height: number; durationMs: number; format: string; pixFmt: string; range: string } {
  const out = spawnSync(tools.ffprobe, [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=codec_name,height,pix_fmt,color_range:format=duration,format_name", "-of", "json", file,
  ]);
  type Stream = { codec_name: string; height: number; pix_fmt: string; color_range?: string };
  const json = JSON.parse(out.stdout.toString("utf8")) as { streams: Stream[]; format: { duration: string; format_name: string } };
  const stream = json.streams[0] as Stream;
  return {
    codec: stream.codec_name, height: stream.height, durationMs: Math.round(Number(json.format.duration) * 1000),
    format: json.format.format_name, pixFmt: stream.pix_fmt, range: stream.color_range ?? "unknown",
  };
}

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "fpvnoise-preview-"));
  // an MJPEG AVI as some DVRs write it, full-range 4:2:2, which Chromium cannot play
  source = path.join(dir, "it's PICT0047.AVI");
  const made = spawnSync(tools.ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=3", "-vf", "format=yuvj422p", "-c:v", "mjpeg", "-q:v", "5", source]);
  if (made.status !== 0) throw new Error(`could not make ${source}: ${made.stderr}`);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("createPreviewer (APP-02)", () => {
  it("APP-02: makes a VP9 WebM copy the player can play, as long as the original", async () => {
    const dest = path.join(dir, "out", "preview.webm");
    const seen: number[] = [];

    await createPreviewer(tools).make(source, dest, { onProgress: (p) => seen.push(p.doneMs) });

    const made = probe(dest);
    expect(made.codec).toBe("vp9");
    expect(made.format).toContain("webm");
    expect(made.height).toBe(240); // never scaled up
    // Chromium fails to decode full-range or 4:2:2 VP9 mid-stream; the copy is limited-range 4:2:0
    expect([made.pixFmt, made.range]).toEqual(["yuv420p", "tv"]);
    expect(Math.abs(made.durationMs - 3_000)).toBeLessThanOrEqual(100);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(3_000);
    expect(readdirSync(path.dirname(dest))).toEqual(["preview.webm"]); // the temporary file is gone
  });

  it("scales a tall video down to the preview height", async () => {
    const dest = path.join(dir, "small.webm");
    await createPreviewer(tools).make(source, dest, { height: 120 });
    expect(probe(dest).height).toBe(120);
  });

  it("OUT-09: a cancelled preview leaves no file behind", async () => {
    const dest = path.join(dir, "cancelled", "preview.webm");
    const controller = new AbortController();
    controller.abort();
    await expect(createPreviewer(tools).make(source, dest, { signal: controller.signal })).rejects.toThrow(/cancelled/);
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(path.dirname(dest)) ? readdirSync(path.dirname(dest)) : []).toEqual([]);
  });

  it("refuses to write over the original", async () => {
    await expect(createPreviewer(tools).make(source, source)).rejects.toThrow(/original/);
    expect(probe(source).codec).toBe("mjpeg");
  });
});
