/**
 * Where the tests find FFmpeg: FPVNOISE_FFMPEG_DIR, or the pinned build `npm run deps -- fetch`
 * puts in .cache/ffmpeg (ADR 0008), in this checkout or, from a git worktree, the main one. Tests fail with this message rather than skip, so a missing
 * FFmpeg is never mistaken for a pass.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function testFfmpegDir(): string {
  const fromEnv = process.env["FPVNOISE_FFMPEG_DIR"];
  if (fromEnv) return fromEnv;

  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const bin = path.join(repo, ".cache/ffmpeg/bin");
  if (existsSync(bin)) return bin;
  // a git worktree has no .cache of its own: use the main checkout's
  const main = mainCheckout(repo);
  const mainBin = main ? path.join(main, ".cache/ffmpeg/bin") : null;
  if (mainBin && existsSync(mainBin)) return mainBin;
  throw new Error(`FFmpeg not found in ${bin}: run npm run deps -- fetch, or set FPVNOISE_FFMPEG_DIR`);
}

/** The main checkout of the repository `dir` is in, when `dir` is a git worktree; null otherwise. */
function mainCheckout(dir: string): string | null {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir, encoding: "utf8" }).trim();
    const main = path.dirname(common);
    return path.resolve(main) === path.resolve(dir) ? null : main;
  } catch {
    return null;
  }
}
