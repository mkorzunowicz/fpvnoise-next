// Checks a libav-build output against native FFmpeg: runs the desktop cutter's stream-copy
// arguments through both and compares the written packets. Input is read from a disk-backed Blob
// and output is written in chunks, as in the browser.
// usage: node tools/libav-build/verify.mjs [libav dir]   (default .cache/libav)
// Native FFmpeg: FPVNOISE_FFMPEG_DIR or the development download in .cache/ffmpeg-dl.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const libavDir = path.resolve(process.argv[2] ?? path.join(root, ".cache/libav"));
const binDir = process.env.FPVNOISE_FFMPEG_DIR ?? (() => {
  const cache = path.join(root, ".cache/ffmpeg-dl");
  const build = fs.existsSync(cache) && fs.readdirSync(cache).find((n) => fs.existsSync(path.join(cache, n, "bin")));
  if (!build) throw new Error(`native FFmpeg not found: set FPVNOISE_FFMPEG_DIR or download it into ${cache}`);
  return path.join(cache, build, "bin");
})();
const exe = (name) => path.join(binDir, process.platform === "win32" ? `${name}.exe` : name);
const native = (args, cwd) => execFileSync(exe("ffmpeg"), [...common, ...args], { cwd, encoding: "utf8" });

// Copied from packages/ffmpeg/src/cutter.ts (copy and the concat join) and run.ts (seconds):
// keep them in step when the cutter's arguments change.
const common = ["-v", "error", "-nostdin", "-y"];
const seconds = (ms) => (ms / 1000).toFixed(3);
// a joined MP4 piece also gets one video time base (recipes.ts pieceArgs); the pieces here are AVI
const pieceArgs = (to) => (/\.(mp4|m4v|mov)$/i.test(to) ? ["-video_track_timescale", "90000"] : []);
const copyArgs = (source, startMs, endMs, to) => [
  "-ss", seconds(startMs), "-i", source,
  "-t", seconds(endMs - startMs),
  "-map", "0:v", "-map", "0:a?", "-c", "copy", "-avoid_negative_ts", "make_zero",
  ...(to.startsWith("piece") ? pieceArgs(to) : []),
  to,
];
const joinArgs = (list, to) => ["-f", "concat", "-safe", "0", "-i", list, "-map", "0", "-c", "copy", to];

// [source, startMs, endMs, output]
const cuts = [
  ["dvr.avi", 4200, 13700, "cut.avi"],
  ["h264.mp4", 4200, 13700, "cut.mp4"],
  ["dvr.ts", 4200, 13700, "cut.ts"],
  ["SPLIT0001.AVI", 6000, 10000, "piece1.avi"],
  ["SPLIT0002.AVI", 0, 5000, "piece2.avi"],
];
const list = "file 'piece1.avi'\nfile 'piece2.avi'\n";

const work = fs.mkdtempSync(path.join(os.tmpdir(), "fpvnoise-libav-verify-"));
let libav;
try {
  const inDir = path.join(work, "in"), webDir = path.join(work, "web"), refDir = path.join(work, "native");
  for (const d of [inDir, webDir, refDir]) fs.mkdirSync(d);

  // Inputs like a DVR's: MJPEG + PCM in AVI, the same split over two files, H.264 + AAC in MP4
  // and in MPEG-TS
  const src = ["-f", "lavfi", "-i", "testsrc2=s=320x240:r=30:d=20", "-f", "lavfi", "-i", "sine=f=440:r=32000:d=20"];
  const h264 = ["-c:v", "libopenh264", "-g", "30", "-b:v", "1M", "-c:a", "aac"];
  native([...src, "-c:v", "mjpeg", "-q:v", "5", "-c:a", "pcm_s16le", "dvr.avi"], inDir);
  native(["-i", "dvr.avi", "-t", "10", "-c", "copy", "SPLIT0001.AVI"], inDir);
  native(["-ss", "10", "-i", "dvr.avi", "-c", "copy", "SPLIT0002.AVI"], inDir);
  native([...src, ...h264, "h264.mp4"], inDir);
  // video only: AAC in TS has no sample rate in the container, and the build has no AAC decoder to
  // find it (spec 10)
  native([...src.slice(0, 4), ...h264.slice(0, 6), "dvr.ts"], inDir);

  // Native reference
  for (const [from, s, e, to] of cuts) native(copyArgs(path.join(inDir, from), s, e, to), refDir);
  fs.writeFileSync(path.join(refDir, "list.txt"), list);
  native(joinArgs("list.txt", "joined.avi"), refDir);

  // The wasm build
  const factory = (await import(pathToFileURL(path.join(libavDir, "libav-fpvnoise.mjs")).href)).default;
  libav = await factory.LibAV({ noworker: true });
  const fds = new Map();
  libav.onwrite = (name, pos, data) => fs.writeSync(fds.get(name), data, 0, data.length, pos);
  const run = async (label, args, to) => {
    await libav.mkwriterdev(to);
    fds.set(to, fs.openSync(path.join(webDir, to), "w"));
    let code;
    try {
      code = await libav.ffmpeg(...common, ...args);
    } finally {
      fs.closeSync(fds.get(to));
      fds.delete(to);
      await libav.unlink(to);
    }
    if (code !== 0) throw new Error(`${label}: wasm ffmpeg exited ${code}`);
  };
  for (const f of ["dvr.avi", "SPLIT0001.AVI", "SPLIT0002.AVI", "h264.mp4", "dvr.ts"]) {
    await libav.mkreadaheadfile(f, await fs.openAsBlob(path.join(inDir, f)));
  }
  for (const [from, s, e, to] of cuts) {
    await run(`cut ${from}`, copyArgs(from, s, e, to), to);
    if (to.startsWith("piece")) await libav.mkreadaheadfile(to, await fs.openAsBlob(path.join(webDir, to)));
  }
  await libav.writeFile("list.txt", list);
  await run("join", joinArgs("list.txt", "joined.avi"), "joined.avi");

  // Compare packet by packet
  const packets = (file) => execFileSync(exe("ffmpeg"), ["-v", "error", "-i", file, "-map", "0", "-c", "copy", "-f", "framemd5", "-"], { encoding: "utf8" })
    .split("\n").filter((l) => l && !l.startsWith("#"));
  let failed = 0;
  for (const name of [...cuts.map((c) => c[3]), "joined.avi"]) {
    const ref = packets(path.join(refDir, name)), web = packets(path.join(webDir, name));
    const same = ref.length > 0 && ref.join("\n") === web.join("\n");
    if (!same) failed += 1;
    console.log(`${same ? "same" : "DIFFERENT"}  ${name}: native ${ref.length} packets, wasm ${web.length}`);
  }
  if (failed) throw new Error(`${failed} output(s) differ from native FFmpeg`);
  console.log("ok: the wasm build writes the same packets as native FFmpeg");
} finally {
  libav?.terminate();
  fs.rmSync(work, { recursive: true, force: true });
}
