import { describe, expect, it } from "vitest";
import type { RgbFrame } from "../ports.js";
import { frameFeatures } from "./index.js";

const W = 160;
const H = 120;

/** Deterministic pseudo-random bytes (mulberry32), so the "static" is the same on every run. */
function randomBytes(seed: number, length: number): Uint8Array {
  let a = seed >>> 0;
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out[i] = ((t ^ (t >>> 14)) >>> 0) & 0xff;
  }
  return out;
}

/** Grey static: every pixel random, R = G = B. */
function staticFrame(seed: number): RgbFrame {
  const grey = randomBytes(seed, W * H);
  const data = new Uint8Array(W * H * 3);
  grey.forEach((v, i) => data.fill(v, i * 3, i * 3 + 3));
  return { timeMs: 0, width: W, height: H, data };
}

/** A smooth diagonal gradient, moved `shift` pixels right: footage-like, with camera motion. */
function gradientFrame(shift: number): RgbFrame {
  const data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const v = Math.round(((x + shift) / W) * 120 + (y / H) * 100);
      data.set([v, v, v], (y * W + x) * 3);
    }
  }
  return { timeMs: 0, width: W, height: H, data };
}

function flatFrame(value: number): RgbFrame {
  return { timeMs: 0, width: W, height: H, data: new Uint8Array(W * H * 3).fill(value) };
}

describe("frameFeatures", () => {
  it("static: neighbouring frames are unrelated and full of fine detail", () => {
    const f = frameFeatures(staticFrame(1), staticFrame(2));

    expect(Math.abs(f.temporalCorrelation ?? 1)).toBeLessThan(0.05);
    // white noise: the 4-neighbour Laplacian has 20x the image variance
    expect(f.laplacianRatio).toBeGreaterThan(15);
    expect(f.lumaEntropy).toBeGreaterThan(7.5);
  });

  it("footage moving between frames: highly correlated, little fine detail", () => {
    const f = frameFeatures(gradientFrame(0), gradientFrame(1));

    expect(f.temporalCorrelation).toBeGreaterThan(0.95);
    expect(f.laplacianRatio).toBeLessThan(0.1);
  });

  it("a flat grey screen: no spread, no entropy, no detail", () => {
    const f = frameFeatures(flatFrame(128), flatFrame(128));

    expect(f.lumaMean).toBeCloseTo(128, 5);
    expect(f.lumaStd).toBe(0);
    expect(f.lumaEntropy).toBe(0);
    expect(f.laplacianRatio).toBe(0);
    // nothing changes, so the two frames count as identical
    expect(f.temporalCorrelation).toBe(1);
  });

  it("has no temporal correlation when the next frame repeats a picture exactly (a frozen DVR frame)", () => {
    // Orqa goggles repeat a frame of static while the signal is lost: a correlation of 1 would read as footage
    const frozen = staticFrame(3);

    expect(frameFeatures(frozen, { ...frozen, data: frozen.data.slice() }).temporalCorrelation).toBeNull();
    expect(frameFeatures(gradientFrame(0), gradientFrame(1)).temporalCorrelation).not.toBeNull();
  });

  it("has no temporal correlation without a next frame (the last frame of a video)", () => {
    expect(frameFeatures(gradientFrame(0)).temporalCorrelation).toBeNull();
  });

  it("uses BT.601 luma, so a pure green frame is brighter than a pure blue one", () => {
    const solid = (r: number, g: number, b: number): RgbFrame => {
      const data = new Uint8Array(W * H * 3);
      for (let i = 0; i < W * H; i += 1) data.set([r, g, b], i * 3);
      return { timeMs: 0, width: W, height: H, data };
    };

    expect(frameFeatures(solid(0, 255, 0)).lumaMean).toBeCloseTo(0.587 * 255, 3);
    expect(frameFeatures(solid(0, 0, 255)).lumaMean).toBeCloseTo(0.114 * 255, 3);
  });

  it("rejects a buffer whose size does not match width x height x 3", () => {
    const bad: RgbFrame = { timeMs: 0, width: W, height: H, data: new Uint8Array(10) };

    expect(() => frameFeatures(bad)).toThrow(/160x120/);
  });
});
