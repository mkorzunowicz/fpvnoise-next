/**
 * The scan worker: an Electron utilityProcess that owns the engine (ADR 0006). FFmpeg decoding,
 * ONNX inference and cutting happen here, never on main's event loop (docs/agents/electron.md).
 * The model is loaded once and reused for every scan.
 */
import { existsSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { createEngine, loadDetector, ScanCancelledError, type Detector, type Engine } from "@fpvnoise/core";
import { createCutter, createFrameSource, createPreviewer, ffmpegTools } from "@fpvnoise/ffmpeg";
import { scanConcurrencyFor } from "@fpvnoise/library-store";
import { createOnnxRunner } from "@fpvnoise/onnx-node";
import type { AppInfo, WorkerReply, WorkerRequest } from "../shared/ipc.js";

const port = process.parentPort;
const reply = (message: WorkerReply): void => port.postMessage(message);

const ffmpegDir = process.env["FPVNOISE_FFMPEG_DIR"] ?? "";
const detectorDir = process.env["FPVNOISE_DETECTOR_DIR"] ?? "";
const problems: string[] = [];

async function detector(): Promise<Detector> {
  const stage1 = JSON.parse(readFileSync(path.join(detectorDir, "stage1.json"), "utf8")) as unknown;
  const onnx = path.join(detectorDir, "stage2.onnx");
  const meta = path.join(detectorDir, "stage2.json");
  if (!existsSync(onnx) || !existsSync(meta)) {
    problems.push(`Stage 2 model not found in ${detectorDir}: scanning with stage 1 only, which keeps every frame it is unsure of.`);
    return loadDetector(stage1);
  }
  try {
    const runner = createOnnxRunner();
    await runner.load(onnx);
    return loadDetector(stage1, { meta: JSON.parse(readFileSync(meta, "utf8")) as unknown, runner });
  } catch (e) {
    // CLS-14: without the runtime, run stage 1 only and say so; never fail the scan
    problems.push(`Stage 2 could not load (${(e as Error).message}): scanning with stage 1 only.`);
    return loadDetector(stage1);
  }
}

const tools = ffmpegTools(ffmpegDir);
const previewer = createPreviewer(tools);

const ready: Promise<Engine> = (async () => {
  if (!existsSync(tools.ffmpeg)) problems.push(`FFmpeg not found in "${ffmpegDir}": nothing can be probed or scanned.`);
  return createEngine({ source: createFrameSource(tools), cutter: createCutter(tools) }, await detector());
})();

const running = new Map<string, AbortController>();

async function handle(req: WorkerRequest): Promise<unknown> {
  const engine = await ready;
  switch (req.op) {
    case "info":
      return { detectorVersion: engine.detectorVersion, platform: process.platform, problems, scanConcurrency: scanConcurrencyFor(availableParallelism()) } satisfies AppInfo;
    case "probe":
      return engine.probe(req.path);
    case "thumbnail":
      return engine.thumbnail(req.path, req.atMs);
    case "continuity":
      return engine.continuity(req.a, req.b);
    case "scan": {
      const controller = new AbortController();
      running.set(req.id, controller);
      try {
        return await engine.scan(req.path, {
          ...req.request,
          signal: controller.signal,
          onProgress: (progress) => reply({ id: req.id, progress: { kind: "scan", progress } }),
          onSegment: (segment) => reply({ id: req.id, progress: { kind: "segment", segment } }),
        });
      } finally {
        running.delete(req.id);
      }
    }
    case "encoders":
      return engine.encoders();
    case "save": {
      const controller = new AbortController();
      running.set(req.id, controller);
      try {
        return await engine.save(
          req.file,
          {
            overwrite: req.overwrite,
            ...(req.encode ? { encode: req.encode } : {}),
            onProgress: (p) => reply({ id: req.id, progress: { kind: "save", doneMs: p.doneMs, totalMs: p.totalMs } }),
          },
          controller.signal,
        );
      } finally {
        running.delete(req.id);
      }
    }
    case "preview": {
      if (existsSync(req.dest)) return req.dest;
      const controller = new AbortController();
      running.set(req.id, controller);
      try {
        await previewer.make(req.path, req.dest, {
          signal: controller.signal,
          onProgress: (p) => reply({ id: req.id, progress: { kind: "preview", doneMs: p.doneMs, durationMs: p.durationMs } }),
        });
        return req.dest;
      } finally {
        running.delete(req.id);
      }
    }
    case "cancel":
      running.get(req.target)?.abort();
      return null;
    default: {
      const never: never = req;
      throw new Error(`unknown worker request ${JSON.stringify(never)}`);
    }
  }
}

port.on("message", (event: { data: WorkerRequest }) => {
  const req = event.data;
  handle(req).then(
    (value) => reply({ id: req.id, ok: true, value }),
    (e: unknown) =>
      reply({
        id: req.id,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        cancelled: e instanceof ScanCancelledError || (running.get(req.id)?.signal.aborted ?? false),
      }),
  );
});
