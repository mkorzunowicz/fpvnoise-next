/**
 * The engine's worker: the web's counterpart of the desktop's scan worker (ADR 0006). libav.js,
 * the decoders and onnxruntime-web run here, never on the page's thread. The detector is loaded
 * once and reused for every scan.
 */
import { createEngine, loadDetector, ScanCancelledError, type Detector, type Engine } from "@fpvnoise/core";
import { createFileRegistry } from "../files.js";
import { idb } from "../idb.js";
import { createWebOnnxRunner } from "./cnnRunner.js";
import { createBrowserCutter } from "./cutter.js";
import { createBrowserDecoder } from "./decoder.js";
import { createLibavMedia, type LibavInstance } from "./libav.js";
import type { EngineInfo, WorkerReply, WorkerRequest } from "./protocol.js";

// docs/agents/media.md: onmessage before any await, or a message sent meanwhile is lost
const inbox: WorkerRequest[] = [];
let handleNow: ((req: WorkerRequest) => void) | null = null;
self.onmessage = (event: MessageEvent<WorkerRequest>) => (handleNow ? handleNow(event.data) : inbox.push(event.data));

const reply = (message: WorkerReply): void => self.postMessage(message);
const base = new URL(import.meta.env.BASE_URL, self.location.origin).href;
const problems: string[] = [];
const files = createFileRegistry(idb);

async function loadLibav(): Promise<LibavInstance> {
  // libav.js finds its wasm next to `LibAV.base`; it runs in a worker of its own (media.md)
  (globalThis as unknown as { LibAV: { base: string } }).LibAV = { base: `${base}libav` };
  const module = (await import(/* @vite-ignore */ `${base}libav/libav-fpvnoise.mjs`)) as { default: { LibAV(): Promise<LibavInstance> } };
  return module.default.LibAV();
}

async function detector(): Promise<Detector> {
  const json = async (name: string): Promise<unknown> => {
    const res = await fetch(`${base}detector/${name}`);
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return res.json() as Promise<unknown>;
  };
  const stage1 = await json("stage1.json");
  try {
    const runner = createWebOnnxRunner();
    await runner.load(`${base}detector/stage2.onnx`);
    return loadDetector(stage1, { meta: await json("stage2.json"), runner });
  } catch (e) {
    // CLS-14: without stage 2, run stage 1 only and say so; never fail the scan
    problems.push(`Stage 2 could not load (${(e as Error).message}): scanning with stage 1 only, which keeps every frame it is unsure of.`);
    return loadDetector(stage1);
  }
}

const ready: Promise<Engine> = (async () => {
  const media = createLibavMedia(await loadLibav(), (uri) => files.file(uri), createBrowserDecoder());
  return createEngine({ source: media.source, cutter: createBrowserCutter(media, files) }, await detector());
})();

const running = new Map<string, AbortController>();
/** Requests the page cancelled; kept until their reply, after `running` has let them go. */
const cancelledIds = new Set<string>();

async function handle(req: WorkerRequest): Promise<unknown> {
  const engine = await ready;
  switch (req.op) {
    case "info":
      return { detectorVersion: engine.detectorVersion, problems } satisfies EngineInfo;
    case "probe":
      return engine.probe(req.path);
    case "thumbnail":
      return engine.thumbnail(req.path, req.atMs);
    case "continuity":
      return engine.continuity(req.a, req.b);
    case "encoders":
      return engine.encoders();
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
    case "cancel":
      if (running.has(req.target)) cancelledIds.add(req.target);
      running.get(req.target)?.abort();
      return null;
    default: {
      const never: never = req;
      throw new Error(`unknown worker request ${JSON.stringify(never)}`);
    }
  }
}

handleNow = (req) => {
  handle(req)
    .then(
      (value) => reply({ id: req.id, ok: true, value }),
      (e: unknown) =>
        reply({
          id: req.id,
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          cancelled: e instanceof ScanCancelledError || cancelledIds.has(req.id),
        }),
    )
    .finally(() => cancelledIds.delete(req.id));
};
for (const req of inbox.splice(0)) handleNow(req);
