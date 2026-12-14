/** The Kotlin module's surface (android/src/main/java/dev/fpvnoise/media). Callers go through src/adapters. */
import { requireNativeModule } from "expo";

export interface NativeProbe {
  durationMs: number;
  frameDurationMs: number;
  width: number;
  height: number;
  fps: number;
  /** The video track's MIME type, `video/avc` for H.264. */
  mime: string;
  /** The container's MIME type, `video/mp4`. */
  containerMime: string | null;
  /** The container's creation date as Android reports it: `20180810T215825.000Z`. */
  date: string | null;
}

interface FpvnoiseMediaModule {
  probe(uri: string): Promise<NativeProbe>;
  /** One buffer for the batch; src/adapters/frameBatch.ts reads it. `requests` is flat: time (ms), height, count for each. */
  framesAt(uri: string, requests: readonly number[]): Promise<ArrayBuffer>;
  keyframes(uri: string, fromMs: number, toMs: number): Promise<number[]>;
  /** Stage 2 (CLS-08) with onnxruntime-android: a file path or file:// URI. */
  loadModel(path: string): Promise<void>;
  /** Copies a stage 2 input on the JS thread; runModel takes the id it returns. */
  putModelInput(input: Float32Array, dims: readonly number[]): number;
  runModel(inputId: number): Promise<{ data: number[]; dims: number[] }>;
  disposeModel(): Promise<void>;
}

export const FpvnoiseMedia = requireNativeModule<FpvnoiseMediaModule>("FpvnoiseMedia");
