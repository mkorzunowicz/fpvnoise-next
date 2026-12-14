/**
 * The CnnRunner port with onnxruntime-web (CLS-08): WebGPU where the browser has it, wasm otherwise
 * (the same build falls back). The bundler serves its wasm from our own origin, beside the code.
 * Loaded once per worker and reused, as on desktop (docs/agents/ml.md).
 */
import type { CancelSignal, CnnRunner, Tensor } from "@fpvnoise/core";
import * as ort from "onnxruntime-web/webgpu";

export function createWebOnnxRunner(): CnnRunner {
  let session: ort.InferenceSession | null = null;
  // one run at a time: onnxruntime-web's session does not take a second run while one is going,
  // and two videos are scanned at once (DET-11)
  let queue: Promise<unknown> = Promise.resolve();
  const runNow = async (input: Tensor, signal?: CancelSignal): Promise<Tensor> => {
    if (!session) throw new Error("the stage 2 model is not loaded: call load() first");
    if (signal?.aborted) throw new Error("stage 2 was cancelled");
    const [inputName] = session.inputNames;
    const [outputName] = session.outputNames;
    if (!inputName || !outputName) throw new Error("the stage 2 model has no input or output");
    const out = (await session.run({ [inputName]: new ort.Tensor("float32", input.data, input.dims) }))[outputName];
    if (!out) throw new Error(`the stage 2 model returned no ${outputName}`);
    const data = await out.getData();
    if (!(data instanceof Float32Array)) throw new Error(`the stage 2 model returned no float32 ${outputName}`);
    return { dims: [...out.dims], data };
  };
  return {
    async load(model) {
      await session?.release();
      const bytes = typeof model === "string" ? new Uint8Array(await (await fetch(model)).arrayBuffer()) : model;
      const providers = "gpu" in navigator ? ["webgpu", "wasm"] : ["wasm"];
      session = await ort.InferenceSession.create(bytes, { executionProviders: providers });
    },
    run(input: Tensor, signal?: CancelSignal): Promise<Tensor> {
      const next = queue.then(
        () => runNow(input, signal),
        () => runNow(input, signal),
      );
      queue = next.catch(() => undefined);
      return next;
    },
    async dispose() {
      await session?.release();
      session = null;
    },
  };
}
