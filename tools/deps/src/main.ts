#!/usr/bin/env node
/**
 * The pinned binaries in deps.json (ADR 0008):
 *   fetch [name...]   download what deps.json pins into .cache/<name>/ (all of them by default)
 *   release <name> --tag <tag> --notes-file <file> [--platform <p>] [--unpack] [--offer <file>]... <file>...
 *                     publish the files as a release of this repo and pin them in deps.json;
 *                     --offer files are published too but not pinned (the LGPL source, a model card)
 */
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { fetchDep, type AssetRef } from "./fetch.js";
import { parseManifest, type Manifest } from "./manifest.js";
import { pinRelease, publish } from "./release.js";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const manifestFile = path.join(repoRoot, "deps.json");

async function readManifest(): Promise<Manifest> {
  return parseManifest(JSON.parse(await readFile(manifestFile, "utf8")) as unknown);
}

/** A release asset over plain HTTPS; while the repo is private, through `gh`, which is signed in. */
async function download(ref: AssetRef, dest: string): Promise<void> {
  const url = `https://github.com/${ref.repo}/releases/download/${encodeURIComponent(ref.tag)}/${encodeURIComponent(ref.name)}`;
  const response = await fetch(url);
  if (response.ok && response.body) {
    await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), createWriteStream(dest));
    return;
  }
  if (response.status !== 404) throw new Error(`${url}: HTTP ${response.status}`);
  try {
    await execFileAsync("gh", ["release", "download", ref.tag, "-R", ref.repo, "-p", ref.name, "-O", dest]);
  } catch (error) {
    throw new Error(`${url} was not found, and gh could not fetch it either (private repo without gh auth login?): ${String(error)}`);
  }
}

/**
 * Windows' own tar.exe (bsdtar) reads zip; Git's GNU tar, often first on the PATH, reads neither zip
 * nor a `C:` path (it takes it for a remote host). BtbN's Linux builds are .tar.xz, which GNU tar reads.
 */
async function unpack(archive: string, into: string): Promise<void> {
  const tar = process.platform === "win32" ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  await execFileAsync(tar, ["-xf", archive, "-C", into]);
}

async function fetchCommand(names: string[]): Promise<void> {
  const manifest = await readManifest();
  const wanted = names.length > 0 ? names : Object.keys(manifest.deps);
  const platform = `${process.platform}-${process.arch}`;
  const failed: string[] = [];
  for (const name of wanted) {
    const binary = manifest.deps[name];
    if (!binary) throw new Error(`deps.json pins no ${name}; it has ${Object.keys(manifest.deps).join(", ")}`);
    try {
      const result = await fetchDep({ name, binary, repo: manifest.repo, cacheRoot: path.join(repoRoot, ".cache"), platform, download, unpack });
      console.log(`${name}: ${binary.tag} ${result === "current" ? "already in" : "fetched into"} .cache/${name}`);
    } catch (error) {
      failed.push(name);
      console.error(error instanceof Error ? error.message : String(error));
    }
  }
  if (failed.length > 0) process.exitCode = 1;
}

async function releaseCommand(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      tag: { type: "string" },
      platform: { type: "string" },
      unpack: { type: "boolean" },
      // a file, not a string: through npm on Windows, cmd.exe escapes a quoted argument's spaces with ^
      "notes-file": { type: "string" },
      offer: { type: "string", multiple: true },
    },
  });
  const [name, ...files] = positionals;
  const notesFile = values["notes-file"];
  if (!name || !values.tag || !notesFile || files.length === 0) {
    throw new Error(`usage: ${RELEASE_USAGE}`);
  }
  const manifest = await readManifest();
  const next = await pinRelease(manifest, {
    name,
    tag: values.tag,
    files,
    ...(values.platform !== undefined && { platform: values.platform }),
    ...(values.unpack === true && { unpack: true }),
  });
  const dropped = (manifest.deps[name]?.assets ?? []).filter((a) => a.platform !== undefined && !next.deps[name]?.assets.some((b) => b.platform === a.platform));
  // --offer files are published beside the pinned ones but never fetched: the LGPL source, a model card
  await publish(manifest.repo, values.tag, [...files, ...(values.offer ?? [])], notesFile);
  await writeFile(`${manifestFile}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  await rename(`${manifestFile}.tmp`, manifestFile);
  console.log(`${name}: ${values.tag} released and pinned in deps.json`);
  for (const a of dropped) console.log(`  ${a.platform} is no longer pinned: release it under ${values.tag} too`);
}

const RELEASE_USAGE =
  "release <name> --tag <tag> --notes-file <file> [--platform <p>] [--unpack] [--offer <file>]... <file>...";

const [command, ...rest] = process.argv.slice(2);
function run(): Promise<void> {
  switch (command) {
    case "fetch":
      return fetchCommand(rest);
    case "release":
      return releaseCommand(rest);
    default:
      return Promise.reject(new Error(`usage: deps fetch [name...] | deps ${RELEASE_USAGE}`));
  }
}
run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
