/**
 * Stage 1 features of a frame (and the frame after it). Spec: docs/specs/03-classifier.md, CLS-02.
 * Every feature is computed on luma and is independent of contrast; they are defined only here, and
 * the Python training code mirrors these definitions (checked by golden fixtures, CLS-12).
 */
import type { RgbFrame } from "../ports.js";

export interface FrameFeatures {
  /** Mean BT.601 luma, 0-255. */
  lumaMean: number;
  /** Standard deviation of luma. Near 0 on a blank screen. */
  lumaStd: number;
  /** Shannon entropy of the 256-bin luma histogram, in bits (0-8). */
  lumaEntropy: number;
  /**
   * Variance of the 4-neighbour Laplacian divided by the luma variance: how much of the image's
   * contrast is pixel-to-pixel detail. About 20 for white noise, well under 1 for footage.
   */
  laplacianRatio: number;
  /**
   * Pearson correlation of luma between this frame and the next: about 0 for static, high for
   * footage. 1 when both frames are flat and equal. Null without a next frame, and when the next
   * frame repeats a picture that is not flat exactly: a frozen frame shows no motion to measure
   * (Orqa goggles repeat a frame of static while the signal is lost), so stage 2 decides.
   */
  temporalCorrelation: number | null;
}

const FLAT_VARIANCE = 1e-6;

/** BT.601 luma of every pixel, row-major. */
export function lumaOf(frame: RgbFrame): Float32Array {
  const pixels = frame.width * frame.height;
  if (frame.data.length !== pixels * 3) {
    throw new RangeError(
      `frame at ${frame.timeMs} ms is ${frame.width}x${frame.height} but has ${frame.data.length} bytes, expected ${pixels * 3}`,
    );
  }
  const luma = new Float32Array(pixels);
  const d = frame.data;
  for (let i = 0, j = 0; i < pixels; i += 1, j += 3) {
    luma[i] = 0.299 * (d[j] as number) + 0.587 * (d[j + 1] as number) + 0.114 * (d[j + 2] as number);
  }
  return luma;
}

function meanAndVariance(values: Float32Array): { mean: number; variance: number } {
  let sum = 0;
  for (const v of values) sum += v;
  const mean = sum / values.length;
  let squares = 0;
  for (const v of values) squares += (v - mean) * (v - mean);
  return { mean, variance: squares / values.length };
}

function entropy(luma: Float32Array): number {
  const bins = new Float64Array(256);
  for (const v of luma) {
    const bin = Math.min(255, Math.max(0, Math.round(v)));
    bins[bin] = (bins[bin] ?? 0) + 1;
  }
  let bits = 0;
  for (const count of bins) {
    if (count === 0) continue;
    const p = count / luma.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

function laplacianVariance(luma: Float32Array, width: number, height: number): number {
  let sum = 0;
  let squares = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const l =
        4 * (luma[i] as number) -
        (luma[i - 1] as number) -
        (luma[i + 1] as number) -
        (luma[i - width] as number) -
        (luma[i + width] as number);
      sum += l;
      squares += l * l;
      n += 1;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return squares / n - mean * mean;
}

function correlation(a: Float32Array, b: Float32Array): number {
  const sa = meanAndVariance(a);
  const sb = meanAndVariance(b);
  const flatA = sa.variance < FLAT_VARIANCE;
  const flatB = sb.variance < FLAT_VARIANCE;
  if (flatA && flatB) return Math.abs(sa.mean - sb.mean) < 1 ? 1 : 0;
  if (flatA || flatB) return 0;
  let covariance = 0;
  for (let i = 0; i < a.length; i += 1) {
    covariance += ((a[i] as number) - sa.mean) * ((b[i] as number) - sb.mean);
  }
  return covariance / a.length / Math.sqrt(sa.variance * sb.variance);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

export function frameFeatures(frame: RgbFrame, next?: RgbFrame): FrameFeatures {
  const luma = lumaOf(frame);
  const { mean, variance } = meanAndVariance(luma);
  const flat = variance < FLAT_VARIANCE;

  let temporalCorrelation: number | null = null;
  if (next) {
    if (next.width !== frame.width || next.height !== frame.height) {
      throw new RangeError(`next frame is ${next.width}x${next.height}, expected ${frame.width}x${frame.height}`);
    }
    const frozen = !flat && sameBytes(frame.data, next.data);
    temporalCorrelation = frozen ? null : correlation(luma, lumaOf(next));
  }

  return {
    lumaMean: mean,
    lumaStd: Math.sqrt(variance),
    lumaEntropy: entropy(luma),
    laplacianRatio: flat ? 0 : laplacianVariance(luma, frame.width, frame.height) / variance,
    temporalCorrelation,
  };
}
