import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CnnRunner, RgbFrame, Tensor } from "../ports.js";
import { CROP_SIZE, createDetector, cropTensor, parseStage1Bundle } from "./index.js";

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as T;

/** The frame fpvtrain's crops fixture is built from: a formula, so no pixels are checked in. */
function formulaFrame(width: number, height: number): RgbFrame {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) data[(y * width + x) * 3 + c] = (x * 7 + y * 13 + c * 61) % 256;
  return { timeMs: 0, width, height, data };
}

describe("cropTensor (CLS-03)", () => {
  const golden = fixture<{
    frame: { width: number; height: number };
    shape: number[];
    sums: number[][];
    probes: { at: [number, number, number, number]; value: number }[];
  }>("crops-golden.json");
  const tensor = cropTensor(formulaFrame(golden.frame.width, golden.frame.height));

  it("CLS-12: gives the same three crops as training", () => {
    expect(tensor.dims).toEqual(golden.shape);
    const plane = CROP_SIZE * CROP_SIZE;
    golden.sums.forEach((channels, k) =>
      channels.forEach((sum, ch) => {
        const start = (k * 3 + ch) * plane;
        const got = tensor.data.subarray(start, start + plane).reduce((a, b) => a + b, 0);
        expect(got).toBeCloseTo(sum, 1);
      }),
    );
    for (const { at, value } of golden.probes) {
      const [k, ch, y, x] = at;
      expect(tensor.data[((k * 3 + ch) * CROP_SIZE + y) * CROP_SIZE + x]).toBeCloseTo(value, 5);
    }
  });

  it("refuses a frame that is not 480 px high", () => {
    expect(() => cropTensor(formulaFrame(640, 360))).toThrow(/480/);
  });
});

/** A runner that returns fixed class probabilities for every crop and counts its calls. */
function scriptedRunner(probs: [number, number, number, number]): CnnRunner & { calls: number } {
  return {
    calls: 0,
    async load() {},
    async dispose() {},
    async run(input: Tensor): Promise<Tensor> {
      this.calls += 1;
      const n = input.dims[0] ?? 0;
      return { dims: [n, 4], data: Float32Array.from({ length: n * 4 }, (_, i) => probs[i % 4] as number) };
    },
  };
}

describe("createDetector", () => {
  const stage1 = parseStage1Bundle(fixture<{ bundle: unknown }>("stage1-golden.json").bundle);
  const frame = formulaFrame(640, 480);
  // the frame and a copy with one pixel changed: correlation about 1, a steady picture decided by
  // stage 1 without the CNN (an exact repeat would be a frozen frame, left to stage 2)
  const moved = frame.data.slice();
  moved[0] = (moved[0] as number) ^ 1;
  const steady = [frame, { ...frame, data: moved }];

  it("lets stage 1 decide when it is sure, without running stage 2", async () => {
    const runner = scriptedRunner([0, 0, 1, 0]);
    const classify = createDetector({ stage1, stage2: { runner, cutThreshold: 0.7 } });
    const verdict = await classify(steady);
    expect(verdict.stage).toBe("features");
    expect(runner.calls).toBe(0);
  });

  it("asks stage 2 when there is no next frame, and cuts only above its threshold (DS-10)", async () => {
    const noisy = createDetector({ stage1, stage2: { runner: scriptedRunner([0.1, 0.1, 0.7, 0.1]), cutThreshold: 0.7 } });
    expect(await noisy([frame])).toEqual({ label: "noise", pNoise: expect.closeTo(0.8, 6), stage: "cnn" });

    const unsure = createDetector({ stage1, stage2: { runner: scriptedRunner([0.2, 0.3, 0.4, 0.1]), cutThreshold: 0.7 } });
    expect(await unsure([frame])).toEqual({ label: "breakup", pNoise: expect.closeTo(0.5, 6), stage: "cnn" });
  });

  it("CLS-14: without stage 2, keeps what stage 1 is unsure of", async () => {
    expect((await createDetector({ stage1 })([frame])).label).toBe("clean");
  });
});
