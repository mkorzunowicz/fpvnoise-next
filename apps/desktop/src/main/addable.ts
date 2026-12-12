/**
 * Which videos a picked or dropped path adds, and which folders the guard must open for them
 * (LIB-01, LIB-02, LIB-03). Main only: it reads the disk.
 */
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { isVideoPath } from "@fpvnoise/core";

/** LIB-02: every video in the folder, recursively. `split/` holds our own output, so it is left out. */
export async function videosIn(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name.toLowerCase() !== "split") found.push(...(await videosIn(full)));
    else if (entry.isFile() && isVideoPath(entry.name)) found.push(full);
  }
  return found;
}

/**
 * A folder adds its videos and is granted; a video file adds itself and grants its folder, where
 * `split/` is written (OUT-03). Anything else, or a path that is gone, adds and grants nothing.
 */
export async function addable(paths: readonly string[]): Promise<{ videos: string[]; roots: string[] }> {
  const videos: string[] = [];
  const roots: string[] = [];
  for (const p of paths) {
    if (!p || !path.isAbsolute(p)) continue;
    const info = await stat(p).catch(() => null);
    if (info?.isDirectory()) {
      roots.push(p);
      videos.push(...(await videosIn(p)));
    } else if (info?.isFile() && isVideoPath(p)) {
      roots.push(path.dirname(p));
      videos.push(p);
    }
  }
  return { videos, roots: [...new Set(roots)] };
}
