import { readFileSync } from "node:fs";
import { cropTensor, type RgbFrame } from "@fpvnoise/core";
import { describe, expect, it } from "vitest";
import { createOnnxRunner } from "./index.js";

const fixtures = new URL("../fixtures/", import.meta.url);
const golden = JSON.parse(readFileSync(new URL("runner-golden.json", fixtures), "utf8")) as {
  frame: { width: number; height: number };
  probs: number[][];
};

/** The crops-golden frame, rebuilt from its formula. */
function formulaFrame(width: number, height: number): RgbFrame {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) data[(y * width + x) * 3 + c] = (x * 7 + y * 13 + c * 61) % 256;
  return { timeMs: 0, width, height, data };
}

describe("onnxruntime-node CnnRunner (CLS-08)", () => {
  it("CLS-12: returns what Python's onnxruntime returns for the same crops", async () => {
    const runner = createOnnxRunner();
    await runner.load(new Uint8Array(readFileSync(new URL("runner-golden.onnx", fixtures))));
    try {
      const out = await runner.run(cropTensor(formulaFrame(golden.frame.width, golden.frame.height)));
      expect(out.dims).toEqual([3, 4]);
      golden.probs.flat().forEach((p, i) => expect(out.data[i]).toBeCloseTo(p, 5));
    } finally {
      await runner.dispose();
    }
  });

  it("says it has no model when run before load", async () => {
    await expect(createOnnxRunner().run({ dims: [1, 3, 224, 224], data: new Float32Array(3 * 224 * 224) })).rejects.toThrow(/load/);
  });
});
