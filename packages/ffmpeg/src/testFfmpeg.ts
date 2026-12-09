/**
 * Where the tests find FFmpeg: FPVNOISE_FFMPEG_DIR, or the development download in .cache/
 * (see README › Development). Tests fail with this message rather than skip, so a missing FFmpeg
 * is never mistaken for a pass.
 */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function testFfmpegDir(): string {
  const fromEnv = process.env["FPVNOISE_FFMPEG_DIR"];
  if (fromEnv) return fromEnv;

  const cache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.cache/ffmpeg-dl");
  const build = existsSync(cache) ? readdirSync(cache).find((name) => existsSync(path.join(cache, name, "bin"))) : undefined;
  if (!build) {
    throw new Error(`FFmpeg not found: set FPVNOISE_FFMPEG_DIR or download it into ${cache} (README › Development)`);
  }
  return path.join(cache, build, "bin");
}
