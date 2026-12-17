/**
 * Where the tests find FFmpeg: FPVNOISE_FFMPEG_DIR, or the pinned build `npm run deps -- fetch`
 * puts in .cache/ffmpeg (ADR 0008). Tests fail with this message rather than skip, so a missing
 * FFmpeg is never mistaken for a pass.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function testFfmpegDir(): string {
  const fromEnv = process.env["FPVNOISE_FFMPEG_DIR"];
  if (fromEnv) return fromEnv;

  const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.cache/ffmpeg/bin");
  if (!existsSync(bin)) throw new Error(`FFmpeg not found in ${bin}: run npm run deps -- fetch, or set FPVNOISE_FFMPEG_DIR`);
  return bin;
}
