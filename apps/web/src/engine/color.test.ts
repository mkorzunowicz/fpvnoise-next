/**
 * The truth here is FFmpeg itself: the desktop's frame source asks it for
 * `scale=-2:H:flags=area -pix_fmt rgb24`, so the web's own conversion must give the same pixels.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { testFfmpegDir } from "../../../../packages/ffmpeg/src/testFfmpeg.js";
import { outputSize, rgbxToRgb, toRgb, type ColorInfo, type YuvImage } from "./color.js";

const ffmpeg = path.join(testFfmpegDir(), process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
const work = mkdtempSync(path.join(tmpdir(), "fpvnoise-color-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** A frame FFmpeg makes (a test pattern with noise, so every level shows up), as raw planes. */
function makeYuv(width: number, height: number, pixFmt: "yuv420p" | "yuv422p"): Uint8Array {
  const file = path.join(work, `${width}x${height}-${pixFmt}.yuv`);
  execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=s=${width}x${height}:d=1`, "-vf", `noise=alls=80:allf=t,format=${pixFmt}`, "-frames:v", "1", "-f", "rawvideo", file]);
  return new Uint8Array(readFileSync(file));
}

/** What the desktop's frame source gets from FFmpeg for those planes. */
function ffmpegRgb(yuv: Uint8Array, width: number, height: number, pixFmt: string, color: ColorInfo, outHeight: number): Uint8Array {
  const input = path.join(work, "in.yuv");
  const output = path.join(work, "out.rgb");
  writeFileSync(input, yuv);
  execFileSync(ffmpeg, [
    "-v", "error", "-y",
    "-f", "rawvideo", "-pix_fmt", pixFmt, "-s", `${width}x${height}`,
    "-color_range", color.fullRange ? "pc" : "tv", "-colorspace", color.matrix === "bt709" ? "bt709" : "bt470bg",
    "-i", input,
    "-vf", `scale=-2:${outHeight}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", output,
  ]);
  return new Uint8Array(readFileSync(output));
}

function planes(data: Uint8Array, width: number, height: number, format: "I420" | "I422"): YuvImage {
  const cw = width / 2;
  const ch = format === "I420" ? height / 2 : height;
  return {
    format, width, height, data,
    layout: [
      { offset: 0, stride: width },
      { offset: width * height, stride: cw },
      { offset: width * height + cw * ch, stride: cw },
    ],
  };
}

function diff(a: Uint8Array, b: Uint8Array): { max: number; mean: number } {
  let max = 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs((a[i] as number) - (b[i] as number));
    sum += d;
    if (d > max) max = d;
  }
  return { max, mean: sum / a.length };
}

describe("toRgb: the frame source's pixels match FFmpeg's (CLS-01)", () => {
  const cases: Array<{ name: string; width: number; height: number; pixFmt: "yuv420p" | "yuv422p"; color: ColorInfo }> = [
    { name: "H.264 DVR, limited BT.601", width: 720, height: 480, pixFmt: "yuv420p", color: { fullRange: false, matrix: "bt601" } },
    { name: "MJPEG DVR, full BT.601, 4:2:0", width: 720, height: 480, pixFmt: "yuv420p", color: { fullRange: true, matrix: "bt601" } },
    { name: "MJPEG, full BT.601, 4:2:2", width: 640, height: 480, pixFmt: "yuv422p", color: { fullRange: true, matrix: "bt601" } },
    { name: "HD, limited BT.709", width: 720, height: 480, pixFmt: "yuv420p", color: { fullRange: false, matrix: "bt709" } },
  ];
  for (const c of cases) {
    it(`CLS-01: ${c.name} at 480p gives FFmpeg's pixels`, () => {
      const yuv = makeYuv(c.width, c.height, c.pixFmt);
      const expected = ffmpegRgb(yuv, c.width, c.height, c.pixFmt, c.color, 480);
      const got = toRgb(planes(yuv, c.width, c.height, c.pixFmt === "yuv420p" ? "I420" : "I422"), c.color, 480);
      expect([got.width, got.height]).toEqual([c.width, 480]);
      expect(got.data.length).toBe(expected.length);
      expect(diff(got.data, expected)).toEqual({ max: 0, mean: 0 });
    });
  }

  it("CLS-01: a 720p source is shrunk to 480p by area, within 3 levels on average of FFmpeg", () => {
    // not exact: swscale's scaled path rounds differently (media.md, "still open"); real 720p
    // DVR frames measured 1.3 levels on average, this noisy pattern a little more
    const yuv = makeYuv(1280, 720, "yuv420p");
    const color: ColorInfo = { fullRange: false, matrix: "bt709" };
    const expected = ffmpegRgb(yuv, 1280, 720, "yuv420p", color, 480);
    const got = toRgb(planes(yuv, 1280, 720, "I420"), color, 480);
    expect([got.width, got.height]).toEqual([854, 480]);
    expect(got.data.length).toBe(expected.length);
    expect(diff(got.data, expected).mean).toBeLessThan(3);
  });
});

describe("outputSize: scale=-2:H", () => {
  it("CLS-01: keeps the aspect ratio with an even width", () => {
    expect(outputSize(720, 480, 480)).toEqual({ width: 720, height: 480 });
    expect(outputSize(1280, 720, 480)).toEqual({ width: 854, height: 480 });
    expect(outputSize(1920, 1080, 480)).toEqual({ width: 854, height: 480 });
    expect(outputSize(1440, 1080, 480)).toEqual({ width: 640, height: 480 });
  });
});

describe("rgbxToRgb: frames a browser decoder hands over as RGB", () => {
  it("CLS-01: drops the fourth byte and keeps the order (RGBX) or swaps it (BGRX)", () => {
    const px = Uint8Array.from([10, 20, 30, 255, 40, 50, 60, 255]);
    expect([...rgbxToRgb(px, 2, 1, "RGBX", 1).data]).toEqual([10, 20, 30, 40, 50, 60]);
    expect([...rgbxToRgb(px, 2, 1, "BGRX", 1).data]).toEqual([30, 20, 10, 60, 50, 40]);
  });

  it("CLS-01: shrinks by area like YUV frames", () => {
    const px = Uint8Array.from([0, 0, 0, 0, 100, 100, 100, 0, 0, 0, 0, 0, 100, 100, 100, 0]);
    const got = rgbxToRgb(px, 2, 2, "RGBX", 1);
    expect([got.width, got.height]).toEqual([2, 1]);
    expect([...got.data]).toEqual([0, 0, 0, 100, 100, 100]);
  });
});
