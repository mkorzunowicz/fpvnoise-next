/**
 * The web cutter (libav.js, the real wasm build in Node) against the desktop cutter on the same
 * cuts: the files must hold the same packets. Output goes through handles over a temp folder, the
 * way the browser writes into a folder the user picked.
 */
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openAsBlob, openSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync, ftruncateSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCutter, ffmpegTools } from "@fpvnoise/ffmpeg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testFfmpegDir } from "../../../../packages/ffmpeg/src/testFfmpeg.js";
import { createFileRegistry } from "../files.js";
import { createBrowserCutter } from "./cutter.js";
import { createLibavMedia, type LibavInstance } from "./libav.js";

const tools = ffmpegTools(testFfmpegDir());
const libavDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../.cache/libav");
const work = mkdtempSync(path.join(tmpdir(), "fpvnoise-webcut-"));
const dvr = path.join(work, "DVR");
const desktopOut = path.join(work, "desktop");
const scratchDir = path.join(work, "scratch");
let cutter: ReturnType<typeof createBrowserCutter>;
/** The same folder, seen through a browser that cannot rename files. */
let stuckCutter: ReturnType<typeof createBrowserCutter>;

/** A folder on disk with the parts of FileSystemDirectoryHandle the cutter and registry use. */
class DiskDir {
  readonly kind = "directory" as const;
  /** `canMove: false` is a browser without FileSystemFileHandle.move. */
  constructor(
    readonly dir: string,
    readonly canMove = true,
  ) {}
  get name(): string {
    return path.basename(this.dir);
  }
  async *values(): AsyncGenerator<DiskDir | DiskFile> {
    for (const e of readdirSync(this.dir, { withFileTypes: true })) yield e.isDirectory() ? new DiskDir(path.join(this.dir, e.name), this.canMove) : this.fileAt(path.join(this.dir, e.name));
  }
  async getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DiskDir> {
    const p = path.join(this.dir, name);
    if (!existsSync(p)) {
      if (!o?.create) throw new DOMException(name, "NotFoundError");
      mkdirSync(p);
    }
    return new DiskDir(p, this.canMove);
  }
  private fileAt(p: string): DiskFile {
    const f = new DiskFile(p);
    if (!this.canMove) Object.defineProperty(f, "move", { value: undefined });
    return f;
  }
  async getFileHandle(name: string, o?: { create?: boolean }): Promise<DiskFile> {
    const p = path.join(this.dir, name);
    if (!existsSync(p)) {
      if (!o?.create) throw new DOMException(name, "NotFoundError");
      writeFileSync(p, "");
    }
    return this.fileAt(p);
  }
  async removeEntry(name: string, o?: { recursive?: boolean }): Promise<void> {
    rmSync(path.join(this.dir, name), { recursive: o?.recursive ?? false });
  }
  async isSameEntry(other: unknown): Promise<boolean> {
    return other instanceof DiskDir && other.dir === this.dir;
  }
}

class DiskFile {
  readonly kind = "file" as const;
  constructor(public file: string) {}
  get name(): string {
    return path.basename(this.file);
  }
  async getFile(): Promise<File> {
    return new File([await openAsBlob(this.file)], this.name);
  }
  async createWritable(): Promise<{ write(c: { position: number; data: Uint8Array }): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> {
    const fd = openSync(this.file, "r+");
    ftruncateSync(fd, 0);
    return {
      write: async ({ position, data }) => void writeSync(fd, data, 0, data.length, position),
      close: async () => closeSync(fd),
      abort: async () => closeSync(fd),
    };
  }
  async move(name: string): Promise<void> {
    const to = path.join(path.dirname(this.file), name);
    renameSync(this.file, to);
    this.file = to;
  }
  async isSameEntry(other: unknown): Promise<boolean> {
    return other instanceof DiskFile && other.file === this.file;
  }
}

/**
 * Each packet as the demuxer presents it, what tools/libav-build/verify.mjs compares: stream, size and
 * checksum exactly, and its time within 1 ms: libav.js is FFmpeg 8.1 and the
 * desktop's 9.1, whose MP4 muxer places video up to a millisecond differently against AAC priming.
 */
function packets(file: string): Array<{ packet: string; ms: number }> {
  const lines = execFileSync(tools.ffmpeg, ["-v", "error", "-i", file, "-map", "0", "-c", "copy", "-f", "framemd5", "-"]).toString().split(/\r?\n/);
  const timeBase = new Map(lines.flatMap((l) => {
    const m = /^#tb (\d+): (\d+)\/(\d+)/.exec(l);
    return m ? [[m[1], Number(m[2]) / Number(m[3])] as const] : [];
  }));
  return lines
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const [stream = "", , pts = "", , size = "", hash = ""] = l.split(",").map((c) => c.trim());
      return { packet: `${stream} ${size} ${hash}`, ms: Number(pts) * (timeBase.get(stream) ?? 0) * 1000 };
    });
}

/** Per stream, the same packets in the same order, each at the same time within `toleranceMs` (so the streams may interleave differently). */
function expectSamePackets(written: string, desktop: string, toleranceMs = 1): void {
  const byStream = (list: ReturnType<typeof packets>): Map<string, ReturnType<typeof packets>> => {
    const map = new Map<string, ReturnType<typeof packets>>();
    for (const p of list) map.set(p.packet.split(" ")[0] ?? "", [...(map.get(p.packet.split(" ")[0] ?? "") ?? []), p]);
    return map;
  };
  const got = byStream(packets(written));
  const want = byStream(packets(desktop));
  expect([...got.keys()].sort()).toEqual([...want.keys()].sort());
  for (const [stream, list] of want) {
    const mine = got.get(stream) ?? [];
    expect(mine.map((p) => p.packet)).toEqual(list.map((p) => p.packet));
    expect(Math.max(...mine.map((p, i) => Math.abs(p.ms - (list[i]?.ms ?? Infinity))))).toBeLessThanOrEqual(toleranceMs);
  }
}

const sources = { avi: "dvr.avi", mp4: "gop.mp4", second: "next.mp4", fine: "PICT0374.mp4", coarse: "PICT0375.mp4" };

beforeAll(async () => {
  mkdirSync(dvr);
  mkdirSync(desktopOut);
  mkdirSync(scratchDir);
  const lavfi = (seconds: number) => ["-f", "lavfi", "-i", `testsrc2=s=160x120:r=30:d=${seconds}`, "-f", "lavfi", "-i", `sine=d=${seconds}`];
  execFileSync(tools.ffmpeg, ["-v", "error", "-y", ...lavfi(4), "-c:v", "mjpeg", "-q:v", "4", "-c:a", "pcm_s16le", path.join(dvr, sources.avi)]);
  execFileSync(tools.ffmpeg, ["-v", "error", "-y", ...lavfi(4), "-c:v", "libopenh264", "-g", "10", "-c:a", "aac", path.join(dvr, sources.mp4)]);
  execFileSync(tools.ffmpeg, ["-v", "error", "-y", ...lavfi(2), "-c:v", "libopenh264", "-g", "10", "-c:a", "aac", path.join(dvr, sources.second)]);
  // one camera, two MP4 time bases (1/125000 and 1/12500), as a Runcam writes them
  execFileSync(tools.ffmpeg, ["-v", "error", "-y", ...lavfi(2), "-c:v", "libopenh264", "-g", "10", "-an", "-video_track_timescale", "125000", path.join(dvr, sources.fine)]);
  execFileSync(tools.ffmpeg, ["-v", "error", "-y", ...lavfi(2), "-c:v", "libopenh264", "-g", "10", "-an", "-video_track_timescale", "12500", path.join(dvr, sources.coarse)]);
  const factory = ((await import(pathToFileURL(path.join(libavDir, "libav-fpvnoise.mjs")).href)) as { default: { LibAV(o: object): Promise<LibavInstance> } }).default;
  const data = new Map<string, unknown>();
  const files = createFileRegistry({ get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v) });
  await files.addFolder(new DiskDir(dvr) as unknown as FileSystemDirectoryHandle);
  const media = createLibavMedia(await factory.LibAV({ noworker: true }), (uri) => files.file(uri));
  cutter = createBrowserCutter(media, files, async () => new DiskDir(scratchDir) as unknown as FileSystemDirectoryHandle);
  const stuckData = new Map<string, unknown>();
  const stuckFiles = createFileRegistry({ get: async (k) => stuckData.get(k), set: async (k, v) => void stuckData.set(k, v) });
  await stuckFiles.addFolder(new DiskDir(dvr, false) as unknown as FileSystemDirectoryHandle);
  stuckCutter = createBrowserCutter(media, stuckFiles, async () => new DiskDir(scratchDir) as unknown as FileSystemDirectoryHandle);
}, 60_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** The same cut by the desktop cutter, on the same sources. */
async function desktopCut(name: string, parts: Array<{ source: string; startMs: number; endMs: number }>): Promise<string> {
  const target = path.join(desktopOut, name);
  await createCutter(tools).write({ path: target, parts: parts.map((p) => ({ ...p, source: path.join(dvr, p.source) })) }, { overwrite: true });
  return target;
}

const web = (p: string): string => `DVR/${p}`;

describe("browser cutter: the desktop's cuts through libav.js", () => {
  it("OUT-08: a part cut by stream copy holds the desktop's packets (MJPEG + PCM in AVI)", async () => {
    const parts = [{ source: sources.avi, startMs: 500, endMs: 2_000 }];
    const result = await cutter.write({ path: web("split/one.avi"), parts: parts.map((p) => ({ ...p, source: web(p.source) })) }, { overwrite: false });
    const written = path.join(dvr, "split", "one.avi");
    expect(result).toMatchObject({ path: web("split/one.avi"), sizeBytes: statSync(written).size });
    expectSamePackets(written, await desktopCut("one.avi", parts));
  });

  it("OUT-08: a part of an H.264 MP4 starts on the keyframe before it, as the desktop's does", async () => {
    const parts = [{ source: sources.mp4, startMs: 1_500, endMs: 3_000 }];
    await cutter.write({ path: web("split/gop.mp4"), parts: parts.map((p) => ({ ...p, source: web(p.source) })) }, { overwrite: false });
    expectSamePackets(path.join(dvr, "split", "gop.mp4"), await desktopCut("gop.mp4", parts));
  });

  it("LNK-07: parts from two videos are joined into one file, and the pieces are removed", async () => {
    const parts = [
      { source: sources.mp4, startMs: 3_000, endMs: 4_000 },
      { source: sources.second, startMs: 0, endMs: 1_000 },
    ];
    await cutter.write({ path: web("split/joined.mp4"), parts: parts.map((p) => ({ ...p, source: web(p.source) })) }, { overwrite: false });
    // the concat demuxer starts each piece where the one before ends, and FFmpeg 8.1 (libav.js) and
    // 9.1 (desktop) end an MP4 piece up to a frame apart: the same packets, shifted less than a frame
    expectSamePackets(path.join(dvr, "split", "joined.mp4"), await desktopCut("joined.mp4", parts), 1000 / 30);
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  it("LNK-07: joins videos whose MP4 time bases differ, at the planned length", async () => {
    const parts = [
      { source: web(sources.fine), startMs: 1_000, endMs: 2_000 },
      { source: web(sources.coarse), startMs: 0, endMs: 1_000 },
    ];
    const result = await cutter.write({ path: web("split/runcam.mp4"), parts }, { overwrite: false });
    expect(result.durationMs).toBeGreaterThanOrEqual(1_990);
  });

  it("OUT-05: never overwrites an existing file unless asked to", async () => {
    writeFileSync(path.join(dvr, "split", "keep.mp4"), "keep me");
    const file = { path: web("split/keep.mp4"), parts: [{ source: web(sources.mp4), startMs: 0, endMs: 1_000 }] };
    await expect(cutter.write(file, { overwrite: false })).rejects.toThrow(/exists/);
    expect(statSync(path.join(dvr, "split", "keep.mp4")).size).toBe(7);
    await cutter.write(file, { overwrite: true });
    expect(statSync(path.join(dvr, "split", "keep.mp4")).size).toBeGreaterThan(7);
  });

  it("OUT-10: refuses to write over a source video", async () => {
    const before = statSync(path.join(dvr, sources.mp4));
    await expect(cutter.write({ path: web(sources.mp4), parts: [{ source: web(sources.mp4), startMs: 0, endMs: 1_000 }] }, { overwrite: true })).rejects.toThrow(/source/);
    expect(statSync(path.join(dvr, sources.mp4)).mtimeMs).toBe(before.mtimeMs);
  });

  it("OUT-09: leaves nothing behind when the result is not what was planned", async () => {
    await expect(cutter.write({ path: web("split/past.mp4"), parts: [{ source: web(sources.mp4), startMs: 0, endMs: 9_000 }] }, { overwrite: false })).rejects.toThrow(/duration/);
    expect(readdirSync(path.join(dvr, "split")).filter((n) => n.startsWith("past"))).toEqual([]);
  });

  it("OUT-09: a browser that cannot rename keeps the existing file and leaves nothing else", async () => {
    writeFileSync(path.join(dvr, "split", "old.mp4"), "old flight");
    const file = { path: web("split/old.mp4"), parts: [{ source: web(sources.mp4), startMs: 0, endMs: 1_000 }] };
    await expect(stuckCutter.write(file, { overwrite: true })).rejects.toThrow(/rename/);
    expect(readdirSync(path.join(dvr, "split")).filter((n) => n.startsWith("old"))).toEqual(["old.mp4"]);
    expect(statSync(path.join(dvr, "split", "old.mp4")).size).toBe(10);
  });

  it("OUT-09: a source that cannot be opened leaves no temporary file", async () => {
    const file = { path: web("split/lost.mp4"), parts: [{ source: web("gone.mp4"), startMs: 0, endMs: 1_000 }] };
    await expect(cutter.write(file, { overwrite: false })).rejects.toThrow();
    expect(readdirSync(path.join(dvr, "split")).filter((n) => n.startsWith("lost"))).toEqual([]);
  });
});
