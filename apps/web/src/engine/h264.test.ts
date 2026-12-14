/**
 * The truth is what FFmpeg wrote: h264_metadata stamps the colour flags into the SPS, and ffprobe
 * reports the profile and level the codec string must carry.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { testFfmpegDir } from "../../../../packages/ffmpeg/src/testFfmpeg.js";
import { avcCodecString, h264Color, hevcCodecString, spsFromAnnexB, spsFromAvcC } from "./h264.js";

const bin = (name: string): string => path.join(testFfmpegDir(), process.platform === "win32" ? `${name}.exe` : name);
const work = mkdtempSync(path.join(tmpdir(), "fpvnoise-h264-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function encode(name: string, metadata: string | null, format: "mp4" | "h264"): Uint8Array {
  const file = path.join(work, `${name}.${format}`);
  execFileSync(bin("ffmpeg"), [
    "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=128x96:d=0.2",
    "-c:v", "libopenh264", ...(metadata ? ["-bsf:v", `h264_metadata=${metadata}`] : []),
    "-f", format, file,
  ]);
  return new Uint8Array(readFileSync(file));
}

/** The avcC box's payload, found in the MP4's bytes. */
function avcC(mp4: Uint8Array): Uint8Array {
  for (let i = 4; i < mp4.length - 4; i++) {
    if (mp4[i] === 0x61 && mp4[i + 1] === 0x76 && mp4[i + 2] === 0x63 && mp4[i + 3] === 0x43) {
      const size = ((mp4[i - 4] as number) << 24) | ((mp4[i - 3] as number) << 16) | ((mp4[i - 2] as number) << 8) | (mp4[i - 1] as number);
      return mp4.subarray(i + 4, i - 4 + size);
    }
  }
  throw new Error("no avcC box");
}

function probe(file: string): { profile: number; level: number } {
  const out = execFileSync(bin("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=profile,level", "-of", "json", file]).toString();
  const stream = (JSON.parse(out) as { streams: Array<{ profile: string; level: number }> }).streams[0];
  return { profile: stream?.profile.includes("Baseline") ? 66 : 0, level: stream?.level ?? 0 };
}

describe("h264Color: range and matrix from the SPS (media.md: never from VideoFrame.colorSpace)", () => {
  it("CLS-01: full-range BT.709 is read from the VUI", () => {
    const sps = spsFromAvcC(avcC(encode("full709", "video_full_range_flag=1:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1", "mp4")));
    expect(h264Color(sps)).toEqual({ fullRange: true, matrix: "bt709" });
  });

  it("CLS-01: full-range BT.601, as many DVRs write it", () => {
    const sps = spsFromAvcC(avcC(encode("full601", "video_full_range_flag=1:colour_primaries=6:transfer_characteristics=6:matrix_coefficients=6", "mp4")));
    expect(h264Color(sps)).toEqual({ fullRange: true, matrix: "bt601" });
  });

  it("CLS-01: no colour description means limited range and BT.601, FFmpeg's default", () => {
    const sps = spsFromAvcC(avcC(encode("plain", null, "mp4")));
    expect(h264Color(sps)).toEqual({ fullRange: false, matrix: "bt601" });
  });

  it("CLS-01: the SPS of an Annex B stream (AVI, MPEG-TS) is found in its first keyframe", () => {
    const sps = spsFromAnnexB(encode("annexb", "video_full_range_flag=1:matrix_coefficients=1", "h264"));
    expect(sps).not.toBeNull();
    expect(h264Color(sps as Uint8Array)).toEqual({ fullRange: true, matrix: "bt709" });
  });
});

describe("avcCodecString", () => {
  it("CLS-01: names the profile, constraints and level for VideoDecoder", () => {
    encode("codec", null, "mp4");
    const sps = spsFromAvcC(avcC(readFileSync(path.join(work, "codec.mp4"))));
    const { profile, level } = probe(path.join(work, "codec.mp4"));
    const codec = avcCodecString(sps);
    expect(codec).toMatch(/^avc1\.[0-9a-f]{6}$/);
    expect(parseInt(codec.slice(5, 7), 16)).toBe(profile);
    expect(parseInt(codec.slice(9, 11), 16)).toBe(level);
  });
});

describe("hevcCodecString", () => {
  it("CLS-01: names the profile, compatibility, tier, level and constraints (ISO/IEC 14496-15 annex E example)", () => {
    // version 1; Main profile, main tier; compatible with Main and Main 10; constraints B0; level 3.1
    const hvcC = Uint8Array.from([1, 0x01, 0x60, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, 93]);
    expect(hevcCodecString(hvcC)).toBe("hvc1.1.6.L93.B0");
  });
});
