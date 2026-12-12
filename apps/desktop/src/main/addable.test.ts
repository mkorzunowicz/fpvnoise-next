import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addable } from "./addable.js";

let root = "";
const at = (...parts: string[]): string => path.join(root, ...parts);

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "fpv-addable-"));
  await mkdir(at("card", "DCIM", "split"), { recursive: true });
  await mkdir(at("loose"));
  for (const f of [["card", "DCIM", "PICT0002.AVI"], ["card", "DCIM", "PICT0001.avi"], ["card", "DCIM", "notes.txt"], ["card", "DCIM", "split", "PICT0001_1.AVI"], ["loose", "ORQA0009.MP4"], ["loose", "readme.md"]]) {
    await writeFile(at(...f), "");
  }
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe("adding dropped paths (LIB-01, LIB-02, LIB-03)", () => {
  it("a folder adds every video inside it, without our own split/ output; the folder is granted", async () => {
    const r = await addable([at("card")]);
    expect(r.videos.sort()).toEqual([at("card", "DCIM", "PICT0001.avi"), at("card", "DCIM", "PICT0002.AVI")]);
    expect(r.roots).toEqual([at("card")]);
  });

  it("a video file adds itself, and its folder is granted so split/ can be written next to it", async () => {
    const r = await addable([at("loose", "ORQA0009.MP4")]);
    expect(r).toEqual({ videos: [at("loose", "ORQA0009.MP4")], roots: [at("loose")] });
  });

  it("other files, and paths that are gone, add nothing and grant nothing", async () => {
    expect(await addable([at("loose", "readme.md"), at("nowhere"), ""])).toEqual({ videos: [], roots: [] });
  });
});
