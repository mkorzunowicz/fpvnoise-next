import { describe, expect, it } from "vitest";
import { parseManifest } from "./manifest.js";

const sha = "a".repeat(64);

describe("parseManifest", () => {
  it("reads each pinned binary's tag and assets, with a platform only where one is given", () => {
    const manifest = parseManifest({
      repo: "owner/name",
      deps: {
        detector: { tag: "detector-stage1-1_stage2-1", assets: [{ name: "stage1.json", sha256: sha }] },
        ffmpeg: { tag: "ffmpeg-9.1-lgpl-1", assets: [{ name: "ffmpeg-win64.zip", sha256: sha, platform: "win32-x64", unpack: true }] },
      },
    });

    expect(manifest.repo).toBe("owner/name");
    expect(manifest.deps["detector"]).toEqual({ tag: "detector-stage1-1_stage2-1", assets: [{ name: "stage1.json", sha256: sha }] });
    expect(manifest.deps["ffmpeg"]?.assets[0]).toEqual({ name: "ffmpeg-win64.zip", sha256: sha, platform: "win32-x64", unpack: true });
  });

  it("names the binary and the field that is wrong", () => {
    const bad = (detector: unknown): unknown => ({ repo: "owner/name", deps: { detector } });

    expect(() => parseManifest(bad({ assets: [] }))).toThrow(/detector: tag/);
    expect(() => parseManifest(bad({ tag: "t", assets: [{ name: "a", sha256: "xyz" }] }))).toThrow(/detector: assets\[0\]\.sha256/);
    expect(() => parseManifest(bad({ tag: "t", assets: [{ name: "../a", sha256: sha }] }))).toThrow(/detector: assets\[0\]\.name/);
    expect(() => parseManifest({ deps: {} })).toThrow(/repo/);
  });
});
