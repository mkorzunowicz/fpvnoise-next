/**
 * The detector bundled with the app (scripts/copy-detector.mjs puts it in assets/detector). Stage 2
 * failing to load falls back to stage 1 and says so (CLS-14), as the desktop's scan worker does.
 */
import { loadDetector, type Detector } from "@fpvnoise/core";
import { Asset } from "expo-asset";
import { createOnnxRunner } from "./adapters/cnnRunner";
import { errorText } from "./errors";

/* eslint-disable @typescript-eslint/no-require-imports -- Metro bundles these at build time */
const stage1: unknown = require("../assets/detector/stage1.json");
const stage2Meta: unknown = require("../assets/detector/stage2.json");
const stage2Model = require("../assets/detector/stage2.onnx") as number;

export async function bundledDetector(): Promise<{ detector: Detector; problem?: string }> {
  try {
    const [asset] = await Asset.loadAsync(stage2Model);
    if (!asset?.localUri) throw new Error("the model file did not unpack");
    const runner = createOnnxRunner();
    await runner.load(asset.localUri);
    return { detector: loadDetector(stage1, { meta: stage2Meta, runner }) };
  } catch (e) {
    return { detector: loadDetector(stage1), problem: `Stage 2 could not load (${errorText(e)}): scanning with stage 1 only.` };
  }
}
