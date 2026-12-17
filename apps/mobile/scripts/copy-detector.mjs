/**
 * Copies the detector into the app bundle (assets/detector, git-ignored: models stay out of git).
 * From FPVNOISE_DETECTOR_DIR, or the bundle pinned in deps.json that `npm run deps -- fetch` puts
 * in .cache/detector (ADR 0008).
 */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repo = path.resolve(app, "..", "..");
const from = process.env.FPVNOISE_DETECTOR_DIR ?? path.join(repo, ".cache", "detector");
const to = path.join(app, "assets", "detector");
const names = ["stage1.json", "stage2.json", "stage2.onnx"];
const missing = names.filter((n) => !existsSync(path.join(from, n)));
if (missing.length > 0) {
  console.error(`The detector is not in ${from} (missing ${missing.join(", ")}): run npm run deps -- fetch, or set FPVNOISE_DETECTOR_DIR.`);
  process.exit(1);
}
mkdirSync(to, { recursive: true });
for (const n of names) copyFileSync(path.join(from, n), path.join(to, n));
console.log(`detector copied from ${from}`);
