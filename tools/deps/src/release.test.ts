import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Manifest } from "./manifest.js";
import { pinRelease } from "./release.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "deps-release-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const manifest: Manifest = {
  repo: "o/r",
  deps: {
    detector: { tag: "detector-stage1-0_stage2-0", assets: [{ name: "stage1.json", sha256: "0".repeat(64) }] },
    ffmpeg: { tag: "ffmpeg-9.1-lgpl-1", assets: [{ name: "ffmpeg-win64.zip", sha256: "1".repeat(64), platform: "win32-x64", unpack: true }] },
  },
};

describe("pinRelease", () => {
  it("pins a new tag to the files given, with each file's SHA-256", async () => {
    await writeFile(path.join(dir, "stage1.json"), "abc");

    const next = await pinRelease(manifest, { name: "detector", tag: "detector-stage1-1_stage2-1", files: [path.join(dir, "stage1.json")] });

    // sha256("abc"), a known value
    expect(next.deps["detector"]).toEqual({
      tag: "detector-stage1-1_stage2-1",
      assets: [{ name: "stage1.json", sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" }],
    });
    expect(next.deps["ffmpeg"]).toEqual(manifest.deps["ffmpeg"]);
  });

  it("refuses, before anything is published, a file name or tag deps.json could not hold, and two files of one name", async () => {
    await writeFile(path.join(dir, "stage 1.json"), "abc");
    await writeFile(path.join(dir, "stage1.json"), "abc");

    await expect(pinRelease(manifest, { name: "detector", tag: "d-1", files: [path.join(dir, "stage 1.json")] })).rejects.toThrow(/name/);
    await expect(pinRelease(manifest, { name: "detector", tag: "d 1", files: [path.join(dir, "stage1.json")] })).rejects.toThrow(/tag/);
    await expect(
      pinRelease(manifest, { name: "detector", tag: "d-1", files: [path.join(dir, "stage1.json"), path.join(dir, "stage1.json")] }),
    ).rejects.toThrow(/stage1\.json.*twice/);
  });

  it("adds another platform's archive to the same tag, and refuses to replace one already published", async () => {
    await writeFile(path.join(dir, "ffmpeg-linux64.tar.xz"), "linux");
    const linux = createHash("sha256").update("linux").digest("hex");

    const next = await pinRelease(manifest, { name: "ffmpeg", tag: "ffmpeg-9.1-lgpl-1", files: [path.join(dir, "ffmpeg-linux64.tar.xz")], platform: "linux-x64", unpack: true });

    expect(next.deps["ffmpeg"]?.assets).toEqual([
      { name: "ffmpeg-win64.zip", sha256: "1".repeat(64), platform: "win32-x64", unpack: true },
      { name: "ffmpeg-linux64.tar.xz", sha256: linux, platform: "linux-x64", unpack: true },
    ]);
    await expect(
      pinRelease(next, { name: "ffmpeg", tag: "ffmpeg-9.1-lgpl-1", files: [path.join(dir, "ffmpeg-linux64.tar.xz")], platform: "linux-x64" }),
    ).rejects.toThrow(/linux-x64.*already.*new tag/);
  });
});
