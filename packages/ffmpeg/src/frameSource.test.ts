import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFrameSource, ffmpegTools } from "./index.js";
import { testFfmpegDir } from "./testFfmpeg.js";

const tools = ffmpegTools(testFfmpegDir());
const FPS = 25;
const FRAMES = 30;
const W = 64;
const H = 48;

let dir: string;
let fixture: string;
/** Every frame of the fixture, from one plain sequential decode: the independent truth. */
let truth: Uint8Array[];

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "fpvnoise-ffmpeg-"));
  // spaces and an apostrophe in the name, as DVR folders have (docs/agents/media.md)
  fixture = path.join(dir, "it's a clip.mkv");
  const made = spawnSync(tools.ffmpeg, [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=${FPS}:d=${FRAMES / FPS},geq=lum='N*8':cb=128:cr=128`,
    // a keyframe every 10 frames; scene-cut detection off, or every brightness step becomes one
    "-c:v", "mpeg4", "-q:v", "2", "-g", "10", "-sc_threshold", "1000000000",
    fixture,
  ]);
  if (made.status !== 0) throw new Error(`could not make the fixture: ${made.stderr}`);

  const decoded = spawnSync(tools.ffmpeg, ["-v", "error", "-i", fixture, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const size = W * H * 3;
  truth = Array.from({ length: decoded.stdout.length / size }, (_, i) =>
    new Uint8Array(decoded.stdout.subarray(i * size, (i + 1) * size)),
  );
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("FFmpeg frame source", () => {
  it("probes duration, frame duration, size and codec", async () => {
    const media = await createFrameSource(tools).probe(fixture);

    expect(media).toMatchObject({ durationMs: 1_200, frameDurationMs: 40, fps: 25, width: W, height: H, codec: "mpeg4" });
    expect(truth).toHaveLength(FRAMES);
  });

  it("LNK-06: reads when the recording started from the container, when it says", async () => {
    const stamped = path.join(dir, "stamped.mp4");
    const made = spawnSync(tools.ffmpeg, ["-v", "error", "-y", "-i", fixture, "-c", "copy", "-metadata", "creation_time=2020-06-30T20:18:10.000000Z", stamped]);
    if (made.status !== 0) throw new Error(`could not make ${stamped}: ${made.stderr}`);

    expect((await createFrameSource(tools).probe(stamped)).recordedAt).toBe("2020-06-30T20:18:10.000Z");
    expect((await createFrameSource(tools).probe(fixture)).recordedAt).toBeUndefined();

    // a DVR whose clock was never set writes the epoch: no evidence of when it recorded
    const unset = path.join(dir, "unset.mp4");
    spawnSync(tools.ffmpeg, ["-v", "error", "-y", "-i", fixture, "-c", "copy", "-metadata", "creation_time=1970-01-01T00:00:05.000000Z", unset]);
    expect((await createFrameSource(tools).probe(unset)).recordedAt).toBeUndefined();
  });

  it("DET-02: returns the exact frame at a time, with its real time", async () => {
    const [frame] = await createFrameSource(tools).frames(fixture, { timeMs: 400, height: H, count: 1 });

    expect(frame?.timeMs).toBe(400);
    expect(frame?.data).toEqual(truth[10]);
  });

  it("DET-02: counts times from the container's start when it is not zero (MP4 offsets, MPEG-TS)", async () => {
    const late = path.join(dir, "late.mp4");
    const made = spawnSync(tools.ffmpeg, ["-v", "error", "-y", "-i", fixture, "-c", "copy", "-output_ts_offset", "0.2", late]);
    if (made.status !== 0) throw new Error(`could not make ${late}: ${made.stderr}`);

    const [frame] = await createFrameSource(tools).frames(late, { timeMs: 400, height: H, count: 1 });

    expect(frame?.timeMs).toBe(400);
    expect(frame?.data[0]).toBe(truth[10]?.[0]);
  });

  it("DET-01: returns the last frame for a time after it starts but before the video ends", async () => {
    // the scan's last sample is at duration − average frame length; in a variable frame rate DVR file
    // the real last frame can start a few ms before that (it was 530 324 against 530 329 ms)
    const source = createFrameSource(tools);
    const alone = await source.frames(fixture, { timeMs: 1_170, height: H, count: 2 });
    const [first, last] = await source.framesAt(fixture, [
      { timeMs: 400, height: H, count: 1 },
      { timeMs: 1_190, height: H, count: 2 },
    ]);

    expect(alone.map((f) => f.timeMs)).toEqual([1_160]);
    expect(alone[0]?.data).toEqual(truth[29]);
    expect(first?.map((f) => f.timeMs)).toEqual([400]);
    expect(last?.map((f) => f.timeMs)).toEqual([1_160]);
    await expect(source.frames(fixture, { timeMs: 5_000, height: H, count: 1 })).rejects.toThrow(/no frame at 5000 ms/);
  });

  it("returns the first frame at or after a time between frames, and the next one", async () => {
    const frames = await createFrameSource(tools).frames(fixture, { timeMs: 410, height: H, count: 2 });

    expect(frames.map((f) => f.timeMs)).toEqual([440, 480]);
    expect(frames[0]?.data).toEqual(truth[11]);
    expect(frames[1]?.data).toEqual(truth[12]);
  });

  it("DET-02: returns the first frame at or after a time in a 30 fps MJPEG AVI too", async () => {
    // AVI's timebase is one frame, and FFmpeg rounds a seek to the nearest tick: 983 ms is frame
    // 29.49, so it starts at frame 29 (966.7 ms), before the time asked for
    const avi = path.join(dir, "PICT0047.AVI");
    const made = spawnSync(tools.ffmpeg, [
      "-v", "error", "-y", "-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=30:d=2,geq=lum='N*8':cb=128:cr=128`,
      "-c:v", "mjpeg", "-q:v", "2", avi,
    ]);
    if (made.status !== 0) throw new Error(`could not make ${avi}: ${made.stderr}`);

    const frames = await createFrameSource(tools).frames(avi, { timeMs: 983, height: H, count: 2 });

    expect(frames.map((f) => f.timeMs)).toEqual([1_000, 1_033]);
  });

  it("returns the frames for many times at once, in the order asked, as one call each would", async () => {
    const results = await createFrameSource(tools).framesAt(fixture, [
      { timeMs: 410, height: H, count: 2 },
      { timeMs: 0, height: H, count: 2 },
      { timeMs: 1_160, height: H, count: 2 }, // the last frame: there is no next one
      { timeMs: 400, height: H, count: 1 },
    ]);

    expect(results.map((frames) => frames.map((f) => f.timeMs))).toEqual([[440, 480], [0, 40], [1_160], [400]]);
    expect(results.map((frames) => frames.map((f) => f.data))).toEqual([
      [truth[11], truth[12]],
      [truth[0], truth[1]],
      [truth[29]],
      [truth[10]],
    ]);
  });

  it("keeps every frame of a batch when frames are a millisecond apart (variable frame rate DVR files)", async () => {
    // frames 0-2 are 1 ms apart, then 40 ms: FFmpeg's constant-rate output would drop two of them
    const vfr = path.join(dir, "vfr.mkv");
    const made = spawnSync(tools.ffmpeg, [
      "-v", "error", "-y", "-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=${FPS}:d=1,geq=lum='N*8':cb=128:cr=128`,
      "-vf", "settb=1/1000,setpts='if(lt(N,3),N*0.001,N*0.04)/TB'", "-fps_mode", "passthrough",
      "-enc_time_base", "1:1000", "-c:v", "mpeg4", "-q:v", "2", "-g", "10", "-sc_threshold", "1000000000", vfr,
    ]);
    if (made.status !== 0) throw new Error(`could not make ${vfr}: ${made.stderr}`);
    const decoded = spawnSync(tools.ffmpeg, ["-v", "error", "-i", vfr, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { maxBuffer: 1 << 26 });
    const frame = (k: number): Uint8Array => new Uint8Array(decoded.stdout.subarray(k * W * H * 3, (k + 1) * W * H * 3));

    const results = await createFrameSource(tools).framesAt(vfr, [
      { timeMs: 0, height: H, count: 2 },
      { timeMs: 400, height: H, count: 2 },
    ]);

    expect(results.map((frames) => frames.map((f) => f.timeMs))).toEqual([[0, 1], [400, 440]]);
    expect(results.map((frames) => frames.map((f) => f.data))).toEqual([[frame(0), frame(1)], [frame(10), frame(11)]]);
  });

  it("DET-02: drops the frame a seek lands on too early, for each time in a batch (30 fps AVI)", async () => {
    const avi = path.join(dir, "batch.avi");
    const made = spawnSync(tools.ffmpeg, [
      "-v", "error", "-y", "-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=30:d=2,geq=lum='N*8':cb=128:cr=128`,
      "-c:v", "mjpeg", "-q:v", "2", avi,
    ]);
    if (made.status !== 0) throw new Error(`could not make ${avi}: ${made.stderr}`);

    const results = await createFrameSource(tools).framesAt(avi, [
      { timeMs: 983, height: H, count: 2 },
      { timeMs: 0, height: H, count: 2 },
    ]);

    expect(results.map((frames) => frames.map((f) => f.timeMs))).toEqual([[1_000, 1_033], [0, 33]]);
  });

  it("CLS-01: scales to the requested height, keeping the aspect ratio", async () => {
    const [frame] = await createFrameSource(tools).frames(fixture, { timeMs: 0, height: 24, count: 1 });

    expect([frame?.width, frame?.height, frame?.data.length]).toEqual([32, 24, 32 * 24 * 3]);
  });

  it("OUT-08: lists the keyframes in a range", async () => {
    expect(await createFrameSource(tools).keyframes(fixture, 0, 1_200)).toEqual([0, 400, 800]);
  });

  it("OUT-08: includes a keyframe exactly at either end of the range", async () => {
    // a cut starting on a keyframe must find that keyframe, not the one before it
    expect(await createFrameSource(tools).keyframes(fixture, 400, 800)).toEqual([400, 800]);
  });

  it("names the file and FFmpeg's message when it fails", async () => {
    const missing = path.join(dir, "missing.mp4");

    await expect(createFrameSource(tools).probe(missing)).rejects.toThrow(/missing\.mp4/);
  });
});
