/**
 * Writes a sample's frames: the frame at `timeMs` and the one after it as lossless PNG at the
 * classifier height (CLS-01, CLS-02), plus a small JPEG of the first for the review page; and reads
 * them back, so features can be recomputed when the core's feature set changes.
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { frameFeatures, type FrameFeatures, type RgbFrame } from "@fpvnoise/core";
import type { FfmpegTools } from "@fpvnoise/ffmpeg";

const execFileAsync = promisify(execFile);

export interface SampleFiles {
  /** `%d` is replaced by 1 and 2. */
  readonly framePattern: string;
  readonly thumb: string;
}

export async function extractSample(
  tools: FfmpegTools,
  uri: string,
  timeMs: number,
  files: SampleFiles,
  options: { width: number; height: number; thumbHeight: number },
): Promise<void> {
  // -ss before -i decodes up to the first frame at or after timeMs, the same frame the dense pass saw
  await execFileAsync(
    tools.ffmpeg,
    [
      "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
      "-ss", (timeMs / 1000).toFixed(3), "-i", uri,
      "-filter_complex", `[0:v]scale=${options.width}:${options.height}:flags=area,split[full][small];[small]scale=-2:${options.thumbHeight}[thumb]`,
      // passthrough: an image sequence defaults to constant rate, which repeats the first frame over a
      // timestamp gap in a variable-rate DVR file instead of writing the next one (docs/agents/media.md)
      "-map", "[full]", "-fps_mode", "passthrough", "-frames:v", "2", "-start_number", "1", files.framePattern,
      "-map", "[thumb]", "-frames:v", "1", "-q:v", "4", "-update", "1", files.thumb,
    ],
    { windowsHide: true, maxBuffer: 1 << 20 },
  );
}

/** Width and height from a PNG's IHDR chunk, which always follows the 8-byte signature. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** A sample PNG back as the RGB24 frame the classifier saw; lossless, so features computed from it match. */
export async function readSampleFrame(tools: FfmpegTools, file: string): Promise<RgbFrame> {
  const { width, height } = pngSize(await readFile(file));
  const { stdout } = await execFileAsync(
    tools.ffmpeg,
    ["-hide_banner", "-nostdin", "-loglevel", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
    { windowsHide: true, encoding: "buffer", maxBuffer: width * height * 3 + (1 << 16) },
  );
  return { timeMs: 0, width, height, data: new Uint8Array(stdout.buffer, stdout.byteOffset, stdout.byteLength) };
}

/** Stage 1 features of a sample, from its two saved frames. */
export async function featuresOfSample(tools: FfmpegTools, files: readonly [string, string]): Promise<FrameFeatures> {
  const [first, second] = await Promise.all(files.map((f) => readSampleFrame(tools, f)));
  return frameFeatures(first as RgbFrame, second);
}
