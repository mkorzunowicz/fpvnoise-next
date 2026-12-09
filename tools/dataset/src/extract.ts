/**
 * Writes a sample's frames: the frame at `timeMs` and the one after it as lossless PNG at the
 * classifier height (CLS-01, CLS-02), plus a small JPEG of the first for the review page.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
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
      "-map", "[full]", "-frames:v", "2", "-start_number", "1", files.framePattern,
      "-map", "[thumb]", "-frames:v", "1", "-q:v", "4", "-update", "1", files.thumb,
    ],
    { windowsHide: true, maxBuffer: 1 << 20 },
  );
}
