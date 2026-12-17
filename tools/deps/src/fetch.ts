/**
 * Fetches one pinned binary into `.cache/<name>/` (ADR 0008).
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PinnedBinary } from "./manifest.js";

export interface AssetRef {
  repo: string;
  tag: string;
  name: string;
}

export interface FetchOptions {
  name: string;
  binary: PinnedBinary;
  repo: string;
  /** The folder that holds one folder per binary: the repo's `.cache`. */
  cacheRoot: string;
  /** `process.platform-process.arch`. */
  platform: string;
  /** Writes one release asset to `dest`. */
  download(ref: AssetRef, dest: string): Promise<void>;
  /** Extracts an archive into `into` as it is, top folder and all. */
  unpack(archive: string, into: string): Promise<void>;
}

/** The file in a fetched folder that names the tag it holds. */
export const TAG_FILE = ".tag";

export async function fetchDep(o: FetchOptions): Promise<"fetched" | "current"> {
  const dir = path.join(o.cacheRoot, o.name);
  const tagFile = path.join(dir, TAG_FILE);
  // the tag alone says the folder is current: a published asset is never replaced (ADR 0008)
  if (existsSync(tagFile) && (await readFile(tagFile, "utf8")).trim() === o.binary.tag) return "current";

  const assets = o.binary.assets.filter((a) => a.platform === undefined || a.platform === o.platform);
  const perPlatform = o.binary.assets.some((a) => a.platform !== undefined);
  const pinnedHere = assets.length > 0 && (!perPlatform || assets.some((a) => a.platform === o.platform));
  if (!pinnedHere) {
    throw new Error(`${o.name}: deps.json pins nothing for ${o.platform}; set ${overrideVariable(o.name)} to a folder you provide`);
  }

  // everything lands in a staging folder first: the cache is replaced only once every asset checks out
  const staging = path.join(o.cacheRoot, `.${o.name}.partial`);
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  try {
    for (const asset of assets) {
      const file = path.join(staging, asset.name);
      await o.download({ repo: o.repo, tag: o.binary.tag, name: asset.name }, file);
      const actual = await sha256Of(file);
      if (actual !== asset.sha256) {
        throw new Error(`${o.name}: ${asset.name} from ${o.binary.tag} has SHA-256 ${actual}, deps.json pins ${asset.sha256}`);
      }
      if (asset.unpack) await unpackStripped(o, file, staging);
    }
    await writeFile(path.join(staging, TAG_FILE), `${o.binary.tag}\n`);
    // the old folder moves aside whole before the new one takes its place: on Windows a running
    // ffmpeg.exe holds it, and deleting it first could leave half a folder still naming the old tag
    const old = path.join(o.cacheRoot, `.${o.name}.old`);
    await rm(old, { recursive: true, force: true });
    if (existsSync(dir)) {
      await rename(dir, old).catch((error: unknown) => {
        throw new Error(`${o.name}: cannot replace ${dir}; close what uses it (the app, a test run) and fetch again (${String(error)})`);
      });
    }
    await rename(staging, dir);
    await rm(old, { recursive: true, force: true });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return "fetched";
}

/** The variable that points a caller at a folder of its own instead of `.cache/<name>`. */
export function overrideVariable(name: string): string {
  return `FPVNOISE_${name.toUpperCase()}_DIR`;
}

/** Unpacks an archive into `into` and removes it; a single top folder (BtbN's builds have one) is dropped. */
async function unpackStripped(o: FetchOptions, archive: string, into: string): Promise<void> {
  const raw = `${archive}.unpacked`;
  await mkdir(raw);
  await o.unpack(archive, raw);
  await rm(archive);
  const top = await readdir(raw, { withFileTypes: true });
  const from = top.length === 1 && top[0]?.isDirectory() ? path.join(raw, top[0].name) : raw;
  for (const entry of await readdir(from)) await rename(path.join(from, entry), path.join(into, entry));
  await rm(raw, { recursive: true, force: true });
}

export async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}
