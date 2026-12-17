import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fetchDep, type AssetRef } from "./fetch.js";
import type { PinnedBinary } from "./manifest.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/** A release whose assets hold the given text; records every download. */
function release(files: Record<string, string>) {
  const asked: string[] = [];
  return {
    asked,
    download: async (ref: AssetRef, dest: string): Promise<void> => {
      asked.push(`${ref.repo}@${ref.tag}/${ref.name}`);
      const text = files[ref.name];
      if (text === undefined) throw new Error(`no asset ${ref.name}`);
      await writeFile(dest, text);
    },
  };
}

/** Stands in for tar: the "archive" names files, one per line, extracted under a top folder like BtbN's. */
async function unpack(archive: string, into: string): Promise<void> {
  for (const name of (await readFile(archive, "utf8")).split("\n")) {
    await mkdir(path.dirname(path.join(into, "ffmpeg-n9.1-lgpl", name)), { recursive: true });
    await writeFile(path.join(into, "ffmpeg-n9.1-lgpl", name), name);
  }
}

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "deps-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("fetchDep", () => {
  const detector: PinnedBinary = {
    tag: "detector-stage1-1_stage2-1",
    assets: [
      { name: "stage1.json", sha256: sha("s1") },
      { name: "stage2.onnx", sha256: sha("onnx") },
    ],
  };

  it("downloads every asset into .cache/<name> and leaves a folder already at the pinned tag alone", async () => {
    const r = release({ "stage1.json": "s1", "stage2.onnx": "onnx" });
    const options = { name: "detector", binary: detector, repo: "o/r", cacheRoot: root, platform: "win32-x64", download: r.download, unpack };

    expect(await fetchDep(options)).toBe("fetched");
    expect(await readFile(path.join(root, "detector", "stage1.json"), "utf8")).toBe("s1");
    expect(await readFile(path.join(root, "detector", "stage2.onnx"), "utf8")).toBe("onnx");
    expect(r.asked).toEqual(["o/r@detector-stage1-1_stage2-1/stage1.json", "o/r@detector-stage1-1_stage2-1/stage2.onnx"]);

    expect(await fetchDep(options)).toBe("current");
    expect(r.asked).toHaveLength(2);
  });

  it("refuses an asset whose SHA-256 is not the pinned one and keeps the folder it had", async () => {
    const old = release({ "stage1.json": "s1", "stage2.onnx": "onnx" });
    await fetchDep({ name: "detector", binary: detector, repo: "o/r", cacheRoot: root, platform: "win32-x64", download: old.download, unpack });
    const next: PinnedBinary = { tag: "detector-stage1-2_stage2-1", assets: [{ name: "stage1.json", sha256: sha("s1 v2") }] };
    const tampered = release({ "stage1.json": "something else" });

    await expect(
      fetchDep({ name: "detector", binary: next, repo: "o/r", cacheRoot: root, platform: "win32-x64", download: tampered.download, unpack }),
    ).rejects.toThrow(/stage1\.json.*SHA-256/);

    expect(await readFile(path.join(root, "detector", "stage1.json"), "utf8")).toBe("s1");
    expect((await readFile(path.join(root, "detector", ".tag"), "utf8")).trim()).toBe("detector-stage1-1_stage2-1");
    expect(await readdir(root)).toEqual(["detector"]);
  });

  const ffmpeg: PinnedBinary = {
    tag: "ffmpeg-9.1-lgpl-1",
    assets: [
      { name: "ffmpeg-win64.zip", sha256: sha("bin/ffmpeg.exe\nbin/ffprobe.exe\nLICENSE.txt"), platform: "win32-x64", unpack: true },
      { name: "ffmpeg-linux64.tar.xz", sha256: sha("bin/ffmpeg\nbin/ffprobe"), platform: "linux-x64", unpack: true },
    ],
  };
  const archives = { "ffmpeg-win64.zip": "bin/ffmpeg.exe\nbin/ffprobe.exe\nLICENSE.txt", "ffmpeg-linux64.tar.xz": "bin/ffmpeg\nbin/ffprobe" };

  it("fetches only this platform's archive and unpacks it without its top folder", async () => {
    const r = release(archives);

    await fetchDep({ name: "ffmpeg", binary: ffmpeg, repo: "o/r", cacheRoot: root, platform: "linux-x64", download: r.download, unpack });

    expect(r.asked).toEqual(["o/r@ffmpeg-9.1-lgpl-1/ffmpeg-linux64.tar.xz"]);
    expect(existsSync(path.join(root, "ffmpeg", "bin", "ffprobe"))).toBe(true);
    expect((await readdir(path.join(root, "ffmpeg"))).sort()).toEqual([".tag", "bin"]);
  });

  it("names the variable to set on a platform nothing is pinned for", async () => {
    const r = release(archives);

    await expect(
      fetchDep({ name: "ffmpeg", binary: ffmpeg, repo: "o/r", cacheRoot: root, platform: "darwin-arm64", download: r.download, unpack }),
    ).rejects.toThrow(/darwin-arm64.*FPVNOISE_FFMPEG_DIR/);
    expect(r.asked).toEqual([]);
  });
});
