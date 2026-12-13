// Checks a libav-build output against native FFmpeg: runs the desktop cutter's stream-copy
// arguments (packages/ffmpeg/src/cutter.ts) through both and compares the written packets.
// Input is read from a disk-backed Blob and output is written in chunks, as in the browser.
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
const native = (args, cwd) => execFileSync(exe("ffmpeg"), ["-v", "error", "-nostdin", "-y", ...args], { cwd, encoding: "utf8" });

const work = fs.mkdtempSync(path.join(os.tmpdir(), "fpvnoise-libav-verify-"));
const inDir = path.join(work, "in"), webDir = path.join(work, "web"), refDir = path.join(work, "native");
for (const d of [inDir, webDir, refDir]) fs.mkdirSync(d);

try {
  // Inputs like a DVR's: MJPEG + PCM in AVI, the same split over two files, and H.264 + AAC in MP4
  const src = ["-f", "lavfi", "-i", "testsrc2=s=320x240:r=30:d=20", "-f", "lavfi", "-i", "sine=f=440:r=32000:d=20"];
  native([...src, "-c:v", "mjpeg", "-q:v", "5", "-c:a", "pcm_s16le", "dvr.avi"], inDir);
  native(["-i", "dvr.avi", "-t", "10", "-c", "copy", "SPLIT0001.AVI"], inDir);
  native(["-ss", "10", "-i", "dvr.avi", "-c", "copy", "SPLIT0002.AVI"], inDir);
  native([...src, "-c:v", "libopenh264", "-g", "30", "-b:v", "1M", "-c:a", "aac", "h264.mp4"], inDir);

  const copyArgs = (from, startS, durS, to) => [
    "-ss", String(startS), "-i", from, "-t", String(durS),
    "-map", "0:v", "-map", "0:a?", "-c", "copy", "-avoid_negative_ts", "make_zero",
    "-f", to.endsWith(".mp4") ? "mp4" : "avi", to,
  ];
  const cuts = [
    ["dvr.avi", 4.2, 9.5, "cut.avi"],
    ["h264.mp4", 4.2, 9.5, "cut.mp4"],
    ["SPLIT0001.AVI", 6, 4, "piece1.avi"],
    ["SPLIT0002.AVI", 0, 5, "piece2.avi"],
  ];
  const joinArgs = ["-f", "concat", "-safe", "0", "-i", "list.txt", "-map", "0", "-c", "copy", "-f", "avi", "joined.avi"];
  const list = "file 'piece1.avi'\nfile 'piece2.avi'\n";

  // Native reference
  for (const [from, s, d, to] of cuts) native(copyArgs(path.join(inDir, from), s, d, to), refDir);
  fs.writeFileSync(path.join(refDir, "list.txt"), list);
  native(joinArgs, refDir);

  // The wasm build
  const factory = (await import(pathToFileURL(path.join(libavDir, "libav-fpvnoise.mjs")).href)).default;
  const libav = await factory.LibAV({ noworker: true });
  const fds = new Map();
  libav.onwrite = (name, pos, data) => fs.writeSync(fds.get(name), data, 0, data.length, pos);
  const run = async (label, args, to) => {
    await libav.mkwriterdev(to);
    fds.set(to, fs.openSync(path.join(webDir, to), "w"));
    const code = await libav.ffmpeg("-v", "error", "-nostdin", "-y", ...args);
    fs.closeSync(fds.get(to));
    await libav.unlink(to);
    if (code !== 0) throw new Error(`${label}: wasm ffmpeg exited ${code}`);
  };
  for (const f of ["dvr.avi", "SPLIT0001.AVI", "SPLIT0002.AVI", "h264.mp4"]) {
    await libav.mkreadaheadfile(f, await fs.openAsBlob(path.join(inDir, f)));
  }
  for (const [from, s, d, to] of cuts) {
    await run(`cut ${from}`, copyArgs(from, s, d, to), to);
    if (to.startsWith("piece")) await libav.mkreadaheadfile(to, await fs.openAsBlob(path.join(webDir, to)));
  }
  await libav.writeFile("list.txt", list);
  await run("join", joinArgs, "joined.avi");
  libav.terminate();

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
  fs.rmSync(work, { recursive: true, force: true });
}
