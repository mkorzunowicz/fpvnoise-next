/**
 * The web's libav.js half against the desktop's FFmpeg on the same files: probe and keyframes must be
 * what the desktop finds (they run the same recipes), and the packets read for a time must start on
 * the keyframe FFmpeg would seek to and carry FFmpeg's times. Runs the real wasm build in Node
 * (tools/libav-build), as verify.mjs does.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, openAsBlob, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createFrameSource, ffmpegTools } from "@fpvnoise/ffmpeg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testFfmpegDir } from "../../../../packages/ffmpeg/src/testFfmpeg.js";
import { createLibavMedia, type LibavInstance, type LibavMedia, type PacketDecoder } from "./libav.js";

const tools = ffmpegTools(testFfmpegDir());
const desktop = createFrameSource(tools);
const libavDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../.cache/libav");
const work = mkdtempSync(path.join(tmpdir(), "fpvnoise-libav-"));
let media: LibavMedia;

const files = {
  /** MJPEG + PCM in AVI, 30 fps: every frame a keyframe, as DVRs write it. */
  avi: path.join(work, "dvr.avi"),
  /** H.264 in MP4 with a 10-frame GOP and a nonzero start. */
  mp4: path.join(work, "gop.mp4"),
  /** H.264 in MP4 whose sound runs a second past its last frame, as DVRs write it. */
  tail: path.join(work, "tail.mp4"),
};

/** Stands in for WebCodecs in Node: one tiny frame per packet at or after `fromMs`, in time order. */
const byPacketTime: PacketDecoder = async (_uri, _stream, packets, fromMs, frames, height) =>
  [...packets]
    .sort((a, b) => a.timeMs - b.timeMs)
    .filter((p) => p.timeMs >= fromMs)
    .slice(0, frames)
    .map((p) => ({ timeMs: p.timeMs, width: 2, height, data: new Uint8Array(6 * height) }));

beforeAll(async () => {
  if (!existsSync(path.join(libavDir, "libav-fpvnoise.mjs"))) throw new Error(`libav.js build not found in ${libavDir}: run tools/libav-build/build.sh`);
  const lavfi = ["-f", "lavfi", "-i", "testsrc2=s=160x120:r=30:d=4", "-f", "lavfi", "-i", "sine=d=4"];
  execFileSync(tools.ffmpeg, ["-v", "error", "-y", ...lavfi, "-c:v", "mjpeg", "-q:v", "4", "-c:a", "pcm_s16le", files.avi]);
  execFileSync(tools.ffmpeg, ["-v", "error", "-y", ...lavfi, "-c:v", "libopenh264", "-g", "10", "-c:a", "aac", "-output_ts_offset", "0.25", files.mp4]);
  execFileSync(tools.ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x120:r=30:d=4", "-f", "lavfi", "-i", "sine=d=5", "-c:v", "libopenh264", "-g", "10", "-c:a", "aac", files.tail]);
  const factory = ((await import(pathToFileURL(path.join(libavDir, "libav-fpvnoise.mjs")).href)) as { default: { LibAV(o: object): Promise<LibavInstance> } }).default;
  media = createLibavMedia(await factory.LibAV({ noworker: true }), async (uri) => openAsBlob(uri), byPacketTime);
  fresh = async () => createLibavMedia(await factory.LibAV({ noworker: true }), async (uri) => openAsBlob(uri));
}, 60_000);
/** A media that has read nothing yet. */
let fresh: () => Promise<LibavMedia>;

it("PA-02: the stream of a video nothing has probed yet is read, not waited on forever", async () => {
  const unread = await fresh();
  const read = Promise.race([unread.stream(files.mp4), new Promise((_, reject) => setTimeout(() => reject(new Error("stream() never returned")), 5_000))]);
  await expect(read).resolves.toMatchObject({ codec: "h264", width: 160, height: 120 });
}, 30_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("createLibavMedia: the desktop's answers through libav.js", () => {
  for (const name of ["avi", "mp4"] as const) {
    it(`LIB-05: probe of ${name} is the desktop's`, async () => {
      expect(await media.source.probe(files[name])).toEqual(await desktop.probe(files[name]));
    });

    it(`OUT-08: keyframes of ${name} are the desktop's`, async () => {
      expect(await media.source.keyframes(files[name], 0, 4000)).toEqual(await desktop.keyframes(files[name], 0, 4000));
    });
  }

  it("DET-02: packets for a time start on the keyframe at or before it, with FFmpeg's frame times", async () => {
    const keyframes = await desktop.keyframes(files.mp4, 0, 4000);
    const read = await media.packets(files.mp4, 1_500, 3);
    const first = read.packets[0];
    expect(first?.key).toBe(true);
    // keyframe times round up (OUT-08), frame times to the nearest ms: the same keyframe is within 1 ms
    const keyframe = keyframes.filter((k) => k <= 1_500).at(-1) as number;
    expect(Math.abs((first?.timeMs ?? -9) - keyframe)).toBeLessThanOrEqual(1);
    const [atKey] = await desktop.frames(files.mp4, { timeMs: first?.timeMs ?? 0, height: 120, count: 1 });
    expect(atKey?.timeMs).toBe(first?.timeMs);
    // times the desktop decodes at and after 1500 ms
    const frames = await desktop.frames(files.mp4, { timeMs: 1_500, height: 120, count: 2 });
    const times = read.packets.map((p) => p.timeMs);
    for (const f of frames) expect(times).toContain(f.timeMs);
  });

  it("DET-02: at the end the last packets are read and the end is reported", async () => {
    const read = await media.packets(files.avi, 3_990, 3);
    expect(read.atEnd).toBe(true);
    expect(read.packets.at(-1)?.timeMs).toBe(3_967);
  });

  it("DET-02: past the last frame, where only the sound runs on, the last frame stands in", async () => {
    const request = { timeMs: 4_500, height: 120, count: 1 as const };
    const [want] = await desktop.frames(files.tail, request);
    // the scan reads the tail first, as it does before its last coarse sample
    await media.packets(files.tail, 3_900, 3);
    const got = await media.source.frames(files.tail, request);
    expect(got.map((f) => f.timeMs)).toEqual([want?.timeMs]);
  });
});
