/**
 * What each platform implements for the core. Spec: docs/specs/10-platform-adapters.md.
 * The video player is deliberately not a port: detection never drives the UI player.
 */
import type { EncodeOptions, MediaInfo, OutputFile, VideoCodec } from "./model.js";

/**
 * The part of `AbortSignal` the core relies on. Declared here because the core compiles without
 * DOM or Node types; any platform's `AbortSignal` satisfies it. DET-07, OUT-12.
 */
export interface CancelSignal {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

/** An uncompressed frame, RGB24, row-major, no padding (width * height * 3 bytes). CLS-01. */
export interface RgbFrame {
  /** Actual presentation time of this frame, which may differ from the requested time. DET-02. */
  timeMs: number;
  width: number;
  height: number;
  data: Uint8Array;
}

export interface FrameRequest {
  timeMs: number;
  /** Output height in pixels; width keeps the aspect ratio. The classifier uses 480. */
  height: number;
  /** 1 for a single frame, 2 for the frame plus the next one (stage 1 features). */
  count: 1 | 2;
}

export interface FrameSource {
  probe(uri: string, signal?: CancelSignal): Promise<MediaInfo>;
  /**
   * Frames starting at the first frame whose time is >= request.timeMs. A time after the last frame
   * starts, but before the video ends, gets that last frame: it is on screen until the end.
   */
  frames(uri: string, request: FrameRequest, signal?: CancelSignal): Promise<RgbFrame[]>;
  /**
   * Frames for several times of one video: one result per request, in order, each exactly what
   * `frames` gives for it; when one time has no frame, the whole call rejects. Cheaper than one call each
   * where opening the video costs (a process per call on desktop).
   */
  framesAt(uri: string, requests: readonly FrameRequest[], signal?: CancelSignal): Promise<RgbFrame[][]>;
  /** Keyframe times in [fromMs, toMs], used to place stream-copy cuts. OUT-08. */
  keyframes(uri: string, fromMs: number, toMs: number, signal?: CancelSignal): Promise<number[]>;
}

/** Float32 tensor in NCHW layout. */
export interface Tensor {
  dims: readonly number[];
  data: Float32Array;
}

/** Runs the stage 2 ONNX model. Preprocessing happens in the core, not here. CLS-04, CLS-08. */
export interface CnnRunner {
  load(model: Uint8Array | string): Promise<void>;
  /** Returns softmax probabilities, shape [batch, 4] in label order clean, breakup, noise, blank (stage2.onnx includes the softmax). */
  run(input: Tensor, signal?: CancelSignal): Promise<Tensor>;
  dispose(): Promise<void>;
}

export interface CutProgress {
  file: OutputFile;
  doneMs: number;
  totalMs: number;
}

/**
 * Writes one output file, by stream copy unless `encode` is given (OUT-15). Must follow OUT-06…OUT-11
 * (temp file, verify, rename).
 */
export interface Cutter {
  write(
    file: OutputFile,
    options: { overwrite: boolean; encode?: EncodeOptions; onProgress?: (p: CutProgress) => void },
    signal?: CancelSignal,
  ): Promise<{ path: string; sizeBytes: number; durationMs: number }>;
  /** OUT-15: the encoder that works on this machine for each codec, by name; a codec with none is left out. */
  encoders(signal?: CancelSignal): Promise<Partial<Record<VideoCodec, string>>>;
}
