/**
 * The CnnRunner port on the phone (CLS-08): onnxruntime-android, the same version as the desktop's
 * onnxruntime-node, inside our Kotlin module. Load once and reuse: a scan runs the model hundreds of
 * times (docs/agents/ml.md).
 */
import type { CnnRunner, Tensor } from "@fpvnoise/core";
import { FpvnoiseMedia } from "../../modules/fpvnoise-media";
import { PhoneMediaError } from "../errors";

export function createOnnxRunner(): CnnRunner {
  let loaded = false;
  return {
    async load(model) {
      if (typeof model !== "string") throw new Error("the phone loads the stage 2 model from a file");
      await FpvnoiseMedia.loadModel(model);
      loaded = true;
    },
    async run(input: Tensor, signal) {
      if (!loaded) throw new Error("the stage 2 model is not loaded: call load() first");
      if (signal?.aborted) throw new PhoneMediaError("stage 2 was cancelled");
      const out = await FpvnoiseMedia.runModel(FpvnoiseMedia.putModelInput(input.data, input.dims));
      return { dims: out.dims, data: Float32Array.from(out.data) };
    },
    async dispose() {
      loaded = false;
      await FpvnoiseMedia.disposeModel();
    },
  };
}
