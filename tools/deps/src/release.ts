/**
 * Publishes a pinned binary as a release of this repo and pins it in deps.json (ADR 0008).
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { sha256Of } from "./fetch.js";
import { parseManifest, type Asset, type Manifest } from "./manifest.js";

const execFileAsync = promisify(execFile);

export interface ReleaseRequest {
  name: string;
  tag: string;
  files: readonly string[];
  /** Set for a per-platform asset (FFmpeg); the other platforms' assets under the same tag stay. */
  platform?: string;
  unpack?: boolean;
}

/** The manifest with `request` pinned: a new tag replaces the entry, the same tag gains a platform. */
export async function pinRelease(manifest: Manifest, request: ReleaseRequest): Promise<Manifest> {
  const added: Asset[] = [];
  for (const file of request.files) {
    added.push({
      name: path.basename(file),
      sha256: await sha256Of(file),
      ...(request.platform !== undefined && { platform: request.platform }),
      ...(request.unpack === true && { unpack: true }),
    });
  }
  const twice = added.find((a, i) => added.findIndex((b) => b.name === a.name) !== i);
  if (twice) throw new Error(`${twice.name} is given twice; a release holds one file of each name`);
  const current = manifest.deps[request.name];
  let assets = added;
  if (current && current.tag === request.tag) {
    if (request.platform === undefined || current.assets.some((a) => a.platform === request.platform)) {
      const what = request.platform ?? "every platform";
      throw new Error(`${request.name} for ${what} is already in ${request.tag}; a published asset is never replaced, release a new tag`);
    }
    assets = [...current.assets, ...added];
  }
  // checked as fetch will read it, so nothing is published that deps.json could not hold
  return parseManifest({ ...manifest, deps: { ...manifest.deps, [request.name]: { tag: request.tag, assets } } });
}

/**
 * Uploads the files to the release `tag`, creating it (never marked latest) if it does not exist.
 * Files the release already holds are skipped, so a run cut off halfway can be repeated; they are
 * never replaced (no --clobber), and fetch checks their SHA-256 against deps.json anyway.
 */
export async function publish(repo: string, tag: string, files: readonly string[], notesFile: string): Promise<void> {
  const held = await execFileAsync("gh", ["release", "view", tag, "-R", repo, "--json", "assets", "-q", ".assets[].name"]).then(
    ({ stdout }) => new Set(stdout.split("\n").filter(Boolean)),
    () => null,
  );
  if (held === null) {
    await execFileAsync("gh", ["release", "create", tag, "-R", repo, "--latest=false", "--title", tag, "--notes-file", notesFile, ...files], { maxBuffer: 1 << 20 });
    return;
  }
  const missing = files.filter((f) => !held.has(path.basename(f)));
  if (missing.length > 0) await execFileAsync("gh", ["release", "upload", tag, "-R", repo, ...missing], { maxBuffer: 1 << 20 });
}
