#!/usr/bin/env node
/**
 * fpvnoise-dataset: builds the detector dataset from DVR footage (docs/specs/09-dataset.md).
 *
 *   extract       pick videos from an archive, pre-label them with the stage 1 heuristic, extract sample frames
 *   review        rebuild review.html from samples.jsonl
 *   apply-review  fold corrections exported from review.html into samples.jsonl
 *   set-split     move whole videos to another split (train, val, test)
 *   features      recompute every sample's stage 1 features from its saved frames
 *   add-frames    add frames of one recording with a label chosen by hand (hard examples)
 *
 * Source videos are only read, never written (AGENTS.md tripwire).
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { HEURISTIC_VERSION, heuristicVerdict, type FrameLabel, type MediaInfo } from "@fpvnoise/core";
import { createFrameSource, ffmpegTools, type FfmpegTools } from "@fpvnoise/ffmpeg";
import { densePass, widthAt, type DensePair } from "./dense.js";
import { extractSample, featuresOfSample } from "./extract.js";
import { assignSplits, pickSamples, rangesFromVerdicts, SOURCE_HARDWARE, sourceOf, type LabelRange, type SourceKind, type Split } from "./plan.js";
import { parseCorrections, reviewPage, type ReviewTile } from "./review.js";

const FRAME_HEIGHT = 480;
const THUMB_HEIGHT = 240;
const STEP_MS = 500;
const MIN_DURATION_MS = 20_000;
const PICK = { cleanPerVideo: 10, maxPerRun: 3, maxRunSamplesPerVideo: 15, unsurePerVideo: 5, marginMs: 2_000 } as const;

interface Video {
  /** Path relative to the archive, with forward slashes. */
  readonly rel: string;
  readonly abs: string;
  readonly id: string;
  /** Recorder and resolution, e.g. "orqa-960p": the unit DS-03 and DS-05 report and split by. */
  readonly device: string;
  readonly media: MediaInfo;
}

interface SampleRecord {
  id: string;
  videoId: string;
  video: string;
  device: string;
  split: Split;
  timeMs: number;
  label: FrameLabel;
  prelabel: FrameLabel;
  reason: string;
  pNoise: number;
  /** Distance to the nearest pre-label boundary; DS-06 drops training frames within 5 s of one. Null if the video has none. */
  boundaryMs: number | null;
  features: DensePair["features"];
  /** The frame and the one after it, relative to the dataset folder. */
  frames: [string, string];
  thumb: string;
  reviewed: boolean;
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Size plus a hash of the first and last MiB: identifies a file without reading all of it (DS-02). */
async function fingerprint(file: string): Promise<string> {
  const { size } = await stat(file);
  const chunk = Math.min(size, 1 << 20);
  const handle = await open(file, "r");
  try {
    const head = Buffer.alloc(chunk);
    const tail = Buffer.alloc(chunk);
    await handle.read(head, 0, chunk, 0);
    await handle.read(tail, 0, chunk, size - chunk);
    return `${size}:${createHash("sha256").update(head).update(tail).digest("hex")}`;
  } finally {
    await handle.close();
  }
}

async function pool<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** The name review.html shows and exports with: the dataset folder's name. */
const datasetName = (out: string): string => path.basename(path.resolve(out));
const toPosix = (p: string): string => p.split(path.sep).join("/");
const writeJson = (file: string, value: unknown): Promise<void> => writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
const writeJsonl = (file: string, rows: readonly unknown[]): Promise<void> =>
  writeFile(file, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const readJsonl = async <T>(file: string): Promise<T[]> =>
  (await readFile(file, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);

/** --ffmpeg, FPVNOISE_FFMPEG_DIR, or the pinned build `npm run deps -- fetch` puts in .cache/ffmpeg. */
function findFfmpeg(flag: string | undefined): FfmpegTools {
  const pinned = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.cache/ffmpeg/bin");
  const dir = flag ?? process.env["FPVNOISE_FFMPEG_DIR"] ?? pinned;
  const tools = ffmpegTools(dir);
  if (!existsSync(tools.ffmpeg)) throw new Error(`no ffmpeg in ${dir}: run npm run deps -- fetch, pass --ffmpeg <dir> or set FPVNOISE_FFMPEG_DIR`);
  return tools;
}

/** A recording's dataset id and device, from its path in the archive. */
function videoOf(rel: string, abs: string, media: MediaInfo): Video {
  const device = `${sourceOf(path.basename(rel))}-${media.height}p`;
  const stem = path.basename(rel).replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "_");
  return { rel, abs, media, device, id: `${device}-${stem}-${sha(rel).slice(0, 6)}` };
}

async function selectVideos(tools: FfmpegTools, archive: string, perDevice: number): Promise<Video[]> {
  const names = (await readdir(archive, { recursive: true })).map(String);
  const candidates = names
    .filter((rel) => sourceOf(path.basename(rel)) !== null)
    .map((rel) => ({ rel: toPosix(rel), abs: path.join(archive, rel) }))
    // a stable shuffle, so every folder and flight session has a chance
    .sort((a, b) => sha(a.rel).localeCompare(sha(b.rel)));
  log(`${candidates.length} DVR recordings in ${archive}; probing`);

  const source = createFrameSource(tools);
  const probed = await pool(candidates, 8, async (c) => {
    try {
      return { ...c, media: await source.probe(c.abs) };
    } catch (e) {
      log(`  skipped ${c.rel}: ${(e as Error).message}`);
      return null;
    }
  });

  const byDevice = new Map<string, Video[]>();
  for (const p of probed) {
    if (!p || p.media.durationMs < MIN_DURATION_MS) continue;
    const video = videoOf(p.rel, p.abs, p.media);
    const list = byDevice.get(video.device) ?? [];
    if (list.length >= perDevice) continue;
    list.push(video);
    byDevice.set(video.device, list);
  }
  for (const [device, list] of byDevice) log(`  ${device}: ${list.length} videos`);
  return [...byDevice.values()].flat();
}

function boundaryDistance(ranges: readonly LabelRange[], timeMs: number): number | null {
  const boundaries = ranges.slice(1).map((r) => r.startMs);
  if (boundaries.length === 0) return null;
  return Math.round(Math.min(...boundaries.map((b) => Math.abs(timeMs - b))));
}

async function processVideo(tools: FfmpegTools, out: string, video: Video, split: Split): Promise<void> {
  const labelFile = path.join(out, "labels", `${video.id}.json`);
  if (existsSync(labelFile)) return; // done in an earlier run

  const started = Date.now();
  const pairs = await densePass(tools, video.abs, video.media, { stepMs: STEP_MS, height: FRAME_HEIGHT });
  if (pairs.length === 0) throw new Error(`no frames decoded from ${video.rel}`);
  await writeJsonl(path.join(out, "prelabels", `${video.id}.jsonl`), pairs);

  const ranges = rangesFromVerdicts(pairs, video.media.durationMs);
  const picked = pickSamples(pairs, PICK);
  const byTime = new Map(pairs.map((p) => [p.timeMs, p]));
  const frameDir = path.join(out, "frames", video.id);
  await mkdir(frameDir, { recursive: true });

  const records: SampleRecord[] = [];
  for (const s of picked) {
    const pair = byTime.get(s.timeMs);
    if (!pair) continue;
    const base = `${String(s.timeMs).padStart(7, "0")}`;
    await extractSample(
      tools,
      video.abs,
      s.timeMs,
      { framePattern: path.join(frameDir, `${base}_%d.png`), thumb: path.join(frameDir, `${base}_thumb.jpg`) },
      { width: widthAt(video.media, FRAME_HEIGHT), height: FRAME_HEIGHT, thumbHeight: THUMB_HEIGHT },
    );
    const rel = (file: string): string => `frames/${video.id}/${file}`;
    records.push({
      id: `${video.id}@${s.timeMs}`,
      videoId: video.id,
      video: video.rel,
      device: video.device,
      split,
      timeMs: s.timeMs,
      label: s.label,
      prelabel: s.label,
      reason: s.reason,
      pNoise: Math.round(pair.pNoise * 1000) / 1000,
      boundaryMs: boundaryDistance(ranges, s.timeMs),
      features: pair.features,
      frames: [rel(`${base}_1.png`), rel(`${base}_2.png`)],
      thumb: rel(`${base}_thumb.jpg`),
      reviewed: false,
    });
  }
  await writeJsonl(path.join(out, "samples", `${video.id}.jsonl`), records);

  // the label file is written last: its presence marks the video done
  await writeJson(labelFile, {
    video: video.rel,
    fingerprint: await fingerprint(video.abs),
    durationMs: video.media.durationMs,
    device: video.device,
    split,
    media: video.media,
    prelabel: { by: HEURISTIC_VERSION, stepMs: STEP_MS, reviewed: false },
    ranges,
  });
  const noiseMs = ranges.filter((r) => r.label !== "clean").reduce((sum, r) => sum + r.endMs - r.startMs, 0);
  log(
    `  ${video.id}: ${pairs.length} pairs, ${ranges.length} ranges, ${(noiseMs / 1000).toFixed(0)} s not clean, ` +
      `${records.length} samples (${((Date.now() - started) / 1000).toFixed(0)} s)`,
  );
}

async function collectSamples(out: string): Promise<SampleRecord[]> {
  const dir = path.join(out, "samples");
  const files = existsSync(dir) ? (await readdir(dir)).filter((f) => f.endsWith(".jsonl")).sort() : [];
  return (await Promise.all(files.map((f) => readJsonl<SampleRecord>(path.join(dir, f))))).flat();
}

async function writeOutputs(out: string, samples: readonly SampleRecord[]): Promise<void> {
  await writeJsonl(path.join(out, "samples.jsonl"), samples);
  // device keys are "<source>-<height>p"; describe each with the hardware that recorded it (DS-03)
  const devices = [...new Set(samples.map((s) => s.device))].sort();
  await writeJson(
    path.join(out, "devices.json"),
    Object.fromEntries(devices.map((d) => [d, SOURCE_HARDWARE[d.replace(/-\d+p$/, "") as SourceKind] ?? "unknown"])),
  );
  const tiles: ReviewTile[] = samples.map((s) => ({
    id: s.id,
    video: `${s.device} · ${s.video}`,
    timeMs: s.timeMs,
    label: s.label,
    prelabel: s.prelabel,
    reason: s.reason,
    pNoise: s.pNoise,
    thumb: s.thumb,
    frame: s.frames[0],
    reviewed: s.reviewed,
  }));
  await writeFile(path.join(out, "review.html"), reviewPage(datasetName(out), tiles));

  const count = (pick: (s: SampleRecord) => string): Record<string, number> =>
    samples.reduce<Record<string, number>>((acc, s) => ({ ...acc, [pick(s)]: (acc[pick(s)] ?? 0) + 1 }), {});
  log(`${samples.length} samples. By label: ${JSON.stringify(count((s) => s.label))}. By split: ${JSON.stringify(count((s) => s.split))}`);
}

async function extract(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      archive: { type: "string" },
      out: { type: "string" },
      "per-device": { type: "string", default: "10" },
      concurrency: { type: "string", default: "3" },
      ffmpeg: { type: "string" },
    },
  });
  if (!values.archive || !values.out) throw new Error("usage: extract --archive <dir> --out <dir> [--per-device 10] [--concurrency 3] [--ffmpeg <dir>]");
  const tools = findFfmpeg(values.ffmpeg);
  const out = path.resolve(values.out);
  for (const dir of ["labels", "prelabels", "samples", "frames"]) await mkdir(path.join(out, dir), { recursive: true });

  const videos = await selectVideos(tools, path.resolve(values.archive), Number(values["per-device"]));
  const splits = assignSplits(
    videos.map((v) => ({ path: v.rel, source: v.device })),
    await previousSplits(out),
  );
  await writeJson(
    path.join(out, "videos.json"),
    videos.map((v) => ({ id: v.id, video: v.rel, device: v.device, split: splits.get(v.rel), media: v.media })),
  );

  let failed = 0;
  await pool(videos, Number(values.concurrency), async (video, i) => {
    log(`[${i + 1}/${videos.length}] ${video.rel}`);
    try {
      await processVideo(tools, out, video, splits.get(video.rel) ?? "train");
    } catch (e) {
      failed += 1;
      log(`  FAILED ${video.rel}: ${(e as Error).message}`);
    }
  });
  await writeOutputs(out, await collectSamples(out));
  if (failed) {
    log(`${failed} videos failed; run again to retry them`);
    process.exitCode = 1;
  }
}

async function review(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { out: { type: "string" } } });
  if (!values.out) throw new Error("usage: review --out <dir>");
  await writeOutputs(values.out, await collectSamples(values.out));
}

async function applyReview(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: { out: { type: "string" }, corrections: { type: "string" }, "allow-other-dataset": { type: "boolean", default: false } },
  });
  if (!values.out || !values.corrections) {
    throw new Error("usage: apply-review --out <dir> --corrections <corrections.json> [--allow-other-dataset]");
  }
  const { labels, approved } = parseCorrections(await readFile(values.corrections, "utf8"), datasetName(values.out), {
    allowOtherDataset: values["allow-other-dataset"],
  });
  const dir = path.join(values.out, "samples");
  const approvedIds = new Set(approved);
  let applied = 0;
  let approvedCount = 0;
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".jsonl"))) {
    const rows = await readJsonl<SampleRecord>(path.join(dir, file));
    let changed = false;
    for (const row of rows) {
      const label = labels[row.id];
      if (label !== undefined) {
        row.label = label;
        applied += 1;
      } else if (approvedIds.has(row.id)) {
        approvedCount += 1;
      } else {
        continue;
      }
      row.reviewed = true;
      changed = true;
    }
    if (changed) {
      const target = path.join(dir, file);
      await writeJsonl(`${target}.tmp`, rows);
      await rename(`${target}.tmp`, target);
    }
  }
  log(`applied ${applied} of ${Object.keys(labels).length} corrections and ${approvedCount} of ${approvedIds.size} approvals`);
  await writeOutputs(values.out, await collectSamples(values.out));
}

interface VideoEntry {
  id: string;
  video: string;
  device: string;
  split: Split;
  media: MediaInfo;
}

/** Splits chosen by an earlier run or by set-split, keyed by the video's archive path (DS-04). */
async function previousSplits(out: string): Promise<Map<string, Split>> {
  const file = path.join(out, "videos.json");
  if (!existsSync(file)) return new Map();
  const entries = JSON.parse(await readFile(file, "utf8")) as VideoEntry[];
  return new Map(entries.map((e) => [e.video, e.split]));
}

const SPLITS: readonly Split[] = ["train", "val", "test"];

async function setSplit(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    options: { out: { type: "string" }, split: { type: "string" } },
    allowPositionals: true,
  });
  const split = values.split as Split | undefined;
  if (!values.out || !split || !SPLITS.includes(split) || positionals.length === 0) {
    throw new Error("usage: set-split --out <dir> --split <train|val|test> <videoId>...");
  }
  const out = values.out;
  const videosFile = path.join(out, "videos.json");
  const entries = JSON.parse(await readFile(videosFile, "utf8")) as VideoEntry[];
  const unknown = positionals.filter((id) => !entries.some((e) => e.id === id));
  if (unknown.length) throw new Error(`no such video in ${videosFile}: ${unknown.join(", ")}`);

  // the split lives in three places; change all of them, each through a temp file
  for (const id of positionals) {
    const labelFile = path.join(out, "labels", `${id}.json`);
    const label = JSON.parse(await readFile(labelFile, "utf8")) as { split: Split };
    await replaceFile(labelFile, `${JSON.stringify({ ...label, split }, null, 2)}\n`);
    const samplesFile = path.join(out, "samples", `${id}.jsonl`);
    const rows = (await readJsonl<SampleRecord>(samplesFile)).map((r) => ({ ...r, split }));
    await replaceFile(samplesFile, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
    log(`  ${id}: ${entries.find((e) => e.id === id)?.split} -> ${split}`);
  }
  const moved = new Set(positionals);
  await replaceFile(videosFile, `${JSON.stringify(entries.map((e) => (moved.has(e.id) ? { ...e, split } : e)), null, 2)}\n`);
  await writeOutputs(out, await collectSamples(out));
}

/** Writes through a temp file, so an interrupted run leaves the old file whole. */
async function replaceFile(file: string, text: string): Promise<void> {
  await writeFile(`${file}.tmp`, text);
  await rename(`${file}.tmp`, file);
}

const jsonl = (rows: readonly unknown[]): string => rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");

/** Recomputes every sample's stage 1 features from its saved frames, after the core's features change. */
async function features(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { out: { type: "string" }, ffmpeg: { type: "string" } } });
  if (!values.out) throw new Error("usage: features --out <dir> [--ffmpeg <dir>]");
  const tools = findFfmpeg(values.ffmpeg);
  const out = values.out;
  const dir = path.join(out, "samples");
  let changed = 0;
  let count = 0;
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".jsonl")).sort()) {
    const rows = await readJsonl<SampleRecord>(path.join(dir, file));
    const recomputed = await pool(rows, 8, (row) => featuresOfSample(tools, [path.join(out, row.frames[0]), path.join(out, row.frames[1])]));
    const updated = rows.map((row, i) => {
      const next = recomputed[i] as DensePair["features"];
      if (JSON.stringify(next) !== JSON.stringify(row.features)) changed += 1;
      return { ...row, features: next };
    });
    count += rows.length;
    await replaceFile(path.join(dir, file), jsonl(updated));
  }
  log(`recomputed the features of ${count} samples; ${changed} changed`);
  await writeOutputs(out, await collectSamples(out));
}

const LABELS: readonly FrameLabel[] = ["clean", "breakup", "noise", "blank"];

/**
 * Adds frames of one recording with a label a person chose: hard examples the pre-labelling would
 * not pick. The video joins the dataset in the given split, or must already be in it (DS-04).
 */
async function addFrames(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      archive: { type: "string" },
      out: { type: "string" },
      video: { type: "string" },
      split: { type: "string" },
      label: { type: "string" },
      at: { type: "string" },
      ffmpeg: { type: "string" },
    },
  });
  const split = values.split as Split | undefined;
  const label = values.label as FrameLabel | undefined;
  const times = (values.at ?? "").split(",").filter(Boolean).map(Number);
  if (!values.archive || !values.out || !values.video || !split || !SPLITS.includes(split) || !label || !LABELS.includes(label) || times.length === 0 || times.some((t) => !Number.isInteger(t) || t < 0)) {
    throw new Error(
      "usage: add-frames --archive <dir> --out <dir> --video <path in archive> --split <train|val|test> " +
        "--label <clean|breakup|noise|blank> --at <ms>,<ms>,... [--ffmpeg <dir>]",
    );
  }
  const tools = findFfmpeg(values.ffmpeg);
  const out = values.out;
  const rel = toPosix(values.video);
  if (sourceOf(path.basename(rel)) === null) throw new Error(`${rel} is not a DVR recording the dataset knows`);
  const abs = path.join(path.resolve(values.archive), rel);
  const video = videoOf(rel, abs, await createFrameSource(tools).probe(abs));

  const videosFile = path.join(out, "videos.json");
  const entries = existsSync(videosFile) ? (JSON.parse(await readFile(videosFile, "utf8")) as VideoEntry[]) : [];
  const known = entries.find((e) => e.video === rel);
  if (known && known.split !== split) throw new Error(`${rel} is in ${known.split}; splits are by video (DS-04), use set-split`);
  if (!known) {
    entries.push({ id: video.id, video: rel, device: video.device, split, media: video.media });
    await replaceFile(videosFile, `${JSON.stringify(entries, null, 2)}\n`);
  }
  const labelFile = path.join(out, "labels", `${video.id}.json`);
  if (!existsSync(labelFile)) {
    // no time ranges: only the frames below are labelled, and the label file marks the video done for extract
    await writeJson(labelFile, {
      video: rel,
      fingerprint: await fingerprint(abs),
      durationMs: video.media.durationMs,
      device: video.device,
      split,
      media: video.media,
      prelabel: { by: "hand", reviewed: true },
      ranges: [],
    });
  }

  const frameDir = path.join(out, "frames", video.id);
  await mkdir(frameDir, { recursive: true });
  const added = await pool(times, 4, async (timeMs): Promise<SampleRecord> => {
    const base = String(timeMs).padStart(7, "0");
    const files = { framePattern: path.join(frameDir, `${base}_%d.png`), thumb: path.join(frameDir, `${base}_thumb.jpg`) };
    await extractSample(tools, abs, timeMs, files, { width: widthAt(video.media, FRAME_HEIGHT), height: FRAME_HEIGHT, thumbHeight: THUMB_HEIGHT });
    const inDataset = (file: string): string => `frames/${video.id}/${file}`;
    const frames: [string, string] = [inDataset(`${base}_1.png`), inDataset(`${base}_2.png`)];
    const features = await featuresOfSample(tools, [path.join(out, frames[0]), path.join(out, frames[1])]);
    const heuristic = heuristicVerdict(features);
    return {
      id: `${video.id}@${timeMs}`,
      videoId: video.id,
      video: rel,
      device: video.device,
      split,
      timeMs,
      label,
      prelabel: heuristic.label,
      reason: "added by hand",
      pNoise: Math.round(heuristic.pNoise * 1000) / 1000,
      boundaryMs: null,
      features,
      frames,
      thumb: inDataset(`${base}_thumb.jpg`),
      reviewed: true,
    };
  });

  const samplesFile = path.join(out, "samples", `${video.id}.jsonl`);
  const existing = existsSync(samplesFile) ? await readJsonl<SampleRecord>(samplesFile) : [];
  const addedIds = new Set(added.map((s) => s.id));
  const merged = [...existing.filter((s) => !addedIds.has(s.id)), ...added].sort((a, b) => a.timeMs - b.timeMs);
  await replaceFile(samplesFile, jsonl(merged));
  log(`${video.id}: added ${added.length} ${label} frames to ${split}`);
  await writeOutputs(out, await collectSamples(out));
}

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

const [command, ...rest] = process.argv.slice(2);
const commands: Record<string, (args: string[]) => Promise<void>> = {
  extract,
  review,
  "apply-review": applyReview,
  "set-split": setSplit,
  features,
  "add-frames": addFrames,
};
const run = command ? commands[command] : undefined;
if (!run) {
  process.stderr.write("usage: fpvnoise-dataset <extract|review|apply-review|set-split|features|add-frames> [options]\n");
  process.exitCode = 2;
} else {
  run(rest).catch((e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  });
}
