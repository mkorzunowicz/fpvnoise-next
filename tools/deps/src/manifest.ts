/**
 * deps.json: each pinned binary's release tag and the SHA-256 of every asset (ADR 0008).
 */

export interface Asset {
  /** The file name in the release; a plain name, never a path. */
  name: string;
  sha256: string;
  /** `process.platform-process.arch` this asset is for (`win32-x64`); absent for every platform. */
  platform?: string;
  /** An archive to unpack into the folder, its top-level directory stripped. */
  unpack?: boolean;
}

export interface PinnedBinary {
  tag: string;
  assets: Asset[];
}

export interface Manifest {
  /** `owner/name` of the GitHub repo whose releases hold the assets. */
  repo: string;
  deps: Record<string, PinnedBinary>;
}

const SHA256 = /^[0-9a-f]{64}$/;
const PLAIN_NAME = /^[\w.+-]+$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAsset(value: unknown, where: string): Asset {
  if (!isObject(value)) throw new Error(`${where} must be an object`);
  const { name, sha256, platform, unpack } = value;
  if (typeof name !== "string" || !PLAIN_NAME.test(name) || name === "." || name === "..") {
    throw new Error(`${where}.name must be a plain file name`);
  }
  if (typeof sha256 !== "string" || !SHA256.test(sha256)) throw new Error(`${where}.sha256 must be 64 lower-case hex digits`);
  if (platform !== undefined && typeof platform !== "string") throw new Error(`${where}.platform must be a string`);
  if (unpack !== undefined && typeof unpack !== "boolean") throw new Error(`${where}.unpack must be true or false`);
  return { name, sha256, ...(platform !== undefined && { platform }), ...(unpack !== undefined && { unpack }) };
}

function parseBinary(value: unknown, name: string): PinnedBinary {
  if (!isObject(value)) throw new Error(`deps.json: ${name} must be an object`);
  const { tag, assets } = value;
  if (typeof tag !== "string" || !PLAIN_NAME.test(tag)) throw new Error(`deps.json: ${name}: tag must be a release tag`);
  if (!Array.isArray(assets)) throw new Error(`deps.json: ${name}: assets must be a list`);
  return { tag, assets: assets.map((a, i) => parseAsset(a, `deps.json: ${name}: assets[${i}]`)) };
}

export function parseManifest(value: unknown): Manifest {
  if (!isObject(value)) throw new Error("deps.json must be an object");
  const { repo, deps } = value;
  if (typeof repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("deps.json: repo must be owner/name");
  if (!isObject(deps)) throw new Error("deps.json: deps must be an object");
  const parsed: Record<string, PinnedBinary> = {};
  for (const [name, binary] of Object.entries(deps)) parsed[name] = parseBinary(binary, name);
  return { repo, deps: parsed };
}
