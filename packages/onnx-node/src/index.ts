/**
 * The CnnRunner port with onnxruntime-node (CLS-08), for the CLI and the desktop app's scan worker.
 * Load once per process and reuse: a scan runs the model hundreds of times (docs/agents/ml.md).
 * Native code: in Electron it lives in the worker process, never on the main thread.
 */
import type { CancelSignal, CnnRunner, Tensor } from "@fpvnoise/core";
import { InferenceSession, Tensor as OrtTensor } from "onnxruntime-node";

export function createOnnxRunner(): CnnRunner {
  let session: InferenceSession | null = null;
  return {
    async load(model) {
      await session?.release();
      session = typeof model === "string" ? await InferenceSession.create(model) : await InferenceSession.create(model);
    },
    async run(input: Tensor, signal?: CancelSignal): Promise<Tensor> {
      if (!session) throw new Error("the stage 2 model is not loaded: call load() first");
      if (signal?.aborted) throw new Error("stage 2 was cancelled");
      const [inputName] = session.inputNames;
      const [outputName] = session.outputNames;
      if (!inputName || !outputName) throw new Error("the stage 2 model has no input or output");
      const out = (await session.run({ [inputName]: new OrtTensor("float32", input.data, input.dims) }))[outputName];
      if (!out || !(out.data instanceof Float32Array)) throw new Error(`the stage 2 model returned no float32 ${outputName}`);
      return { dims: [...out.dims], data: out.data };
    },
    async dispose() {
      await session?.release();
      session = null;
    },
  };
}
