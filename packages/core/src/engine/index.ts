/**
 * The engine: the coarse operations a UI asks of a platform (ADR 0006). Built here from the ports,
 * so every platform scans, saves and versions its results the same way. The desktop app runs it in
 * a worker process and reaches it over IPC; other apps call it in-process.
 */
import { createDetector, parseStage1Bundle, type Classify } from "../classifier/index.js";
import { frameSimilarity } from "../link/index.js";
import type { EncodeOptions, MediaInfo, OutputFile, Timeline, VideoCodec } from "../model.js";
import type { CancelSignal, CnnRunner, Cutter, CutProgress, FrameSource, RgbFrame } from "../ports.js";
import { CLASSIFIER_FRAME_HEIGHT, scanVideo, toTimeline, type PostProcessSettings, type RawSegment, type ScanProgress, type ScanVerdict } from "../scan/index.js";

export interface Detector {
  classify: Classify;
  /** detectorVersion (CLS-11): stage 1 and stage 2 versions together. */
  version: string;
}

export interface EngineScanOptions {
  stepMs: number;
  postProcess: PostProcessSettings;
  onProgress?: (progress: ScanProgress) => void;
  /** DET-08: each kept range as soon as both its ends are known, so a UI can draw it live. */
  onSegment?: (segment: RawSegment) => void;
  signal?: CancelSignal;
}

export interface EngineScanResult {
  media: MediaInfo;
  timeline: Timeline;
  /** Kept ranges as detected, so changed post-processing settings need no new scan (DET-04). */
  raw: RawSegment[];
  /** The confidence strip (TL-08). */
  verdicts: ScanVerdict[];
}

export interface SaveResult {
  path: string;
  sizeBytes: number;
  durationMs: number;
}

export interface Engine {
  readonly detectorVersion: string;
  probe(uri: string, signal?: CancelSignal): Promise<MediaInfo>;
  /** Throws ScanCancelledError when cancelled; the caller keeps its previous timeline (DET-07). */
  scan(uri: string, options: EngineScanOptions): Promise<EngineScanResult>;
  /** One output file, by stream copy or re-encoded (OUT-15), through a verified temporary file (OUT-06…OUT-11). */
  save(
    file: OutputFile,
    options: { overwrite: boolean; encode?: EncodeOptions; onProgress?: (p: CutProgress) => void },
    signal?: CancelSignal,
  ): Promise<SaveResult>;
  /** OUT-15: the encoder that works on this machine for each codec; a codec with none is left out. */
  encoders(signal?: CancelSignal): Promise<Partial<Record<VideoCodec, string>>>;
  /** A frame for the library list (LIB-08). */
  thumbnail(uri: string, atMs: number, height?: number): Promise<RgbFrame>;
  /** LNK-04: how alike the last frame of `a` and the first frame of `b` are, -1 to 1. */
  continuity(a: string, b: string, signal?: CancelSignal): Promise<number>;
}

export const THUMBNAIL_HEIGHT = 96;
const FRAME_HEIGHT = 480;

export function createEngine(
  ports: { source: FrameSource; cutter: Cutter },
  detector: Detector,
  options: { now?: () => string } = {},
): Engine {
  const now = options.now ?? ((): string => new Date().toISOString());
  return {
    detectorVersion: detector.version,
    probe: (uri, signal) => ports.source.probe(uri, signal),
    async scan(uri, o) {
      const result = await scanVideo(
        uri,
        { source: ports.source, classify: detector.classify },
        { stepMs: o.stepMs, ...(o.signal ? { signal: o.signal } : {}), ...(o.onProgress ? { onProgress: o.onProgress } : {}), ...(o.onSegment ? { onSegment: o.onSegment } : {}) },
      );
      const scan = { detectorVersion: detector.version, stepMs: o.stepMs, finishedAt: now() };
      return {
        media: result.media,
        timeline: { ...toTimeline(result.segments, result.media.durationMs, o.postProcess, scan), raw: result.segments },
        raw: result.segments,
        verdicts: result.verdicts,
      };
    },
    save: (file, o, signal) => ports.cutter.write(file, o, signal),
    encoders: (signal) => ports.cutter.encoders(signal),
    async thumbnail(uri, atMs, height = THUMBNAIL_HEIGHT) {
      const [frame] = await ports.source.frames(uri, { timeMs: atMs, height, count: 1 });
      if (!frame) throw new RangeError(`no frame at ${atMs} ms in ${uri}`);
      return frame;
    },
    async continuity(a, b, signal) {
      const media = await ports.source.probe(a, signal);
      // floor: whole milliseconds (DET-02), and a seek past the last frame finds nothing
      const lastMs = Math.max(0, Math.floor(media.durationMs - media.frameDurationMs));
      const [last] = await ports.source.frames(a, { timeMs: lastMs, height: CLASSIFIER_FRAME_HEIGHT, count: 1 }, signal);
      const [first] = await ports.source.frames(b, { timeMs: 0, height: CLASSIFIER_FRAME_HEIGHT, count: 1 }, signal);
      return last && first ? frameSimilarity(last, first) : 0;
    },
  };
}

function stage2Meta(json: unknown): { version: string; cutThreshold: number } {
  const o = (typeof json === "object" && json !== null ? json : {}) as Record<string, unknown>;
  const version = o["version"];
  const cutThreshold = o["cutThreshold"];
  if (typeof version !== "string" || typeof cutThreshold !== "number" || !(cutThreshold >= 0.5 && cutThreshold <= 1)) {
    throw new TypeError("invalid stage 2 bundle: needs a version and a cutThreshold between 0.5 and 1");
  }
  return { version, cutThreshold };
}

/**
 * The detector from a bundle's files: stage1.json, and stage2.json with a runner that has loaded
 * stage2.onnx. Without stage 2 the version says so, and unsure frames are kept (CLS-14).
 */
export function loadDetector(stage1Json: unknown, stage2?: { meta: unknown; runner: CnnRunner }): Detector {
  const stage1 = parseStage1Bundle(stage1Json);
  if (!stage2) return { classify: createDetector({ stage1 }), version: `${stage1.version}+features-only` };
  const meta = stage2Meta(stage2.meta);
  return {
    classify: createDetector({ stage1, stage2: { runner: stage2.runner, cutThreshold: meta.cutThreshold } }),
    version: `${stage1.version}+${meta.version}`,
  };
}
