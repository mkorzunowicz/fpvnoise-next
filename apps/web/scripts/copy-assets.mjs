/**
 * Copies what the web app serves but git does not hold into public/ (git-ignored): our libav.js
 * build (tools/libav-build, LGPL: its own replaceable files) and the detector bundle, both pinned
 * in deps.json and fetched into .cache by `npm run deps -- fetch` (ADR 0008). onnxruntime-web's wasm
 * needs no copy: Vite serves and bundles it from the import.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repo = path.resolve(app, "..", "..");
const pub = path.join(app, "public");

function copy(from, names, to) {
  const missing = names.filter((n) => !existsSync(path.join(from, n)));
  if (missing.length > 0) {
    console.error(`Missing in ${from}: ${missing.join(", ")}`);
    process.exit(1);
  }
  mkdirSync(to, { recursive: true });
  for (const n of names) copyFileSync(path.join(from, n), path.join(to, n));
}

const libav = process.env.FPVNOISE_LIBAV_DIR ?? path.join(repo, ".cache", "libav");
if (!existsSync(libav)) {
  console.error(`The libav.js build is not in ${libav}: run npm run deps -- fetch, or set FPVNOISE_LIBAV_DIR.`);
  process.exit(1);
}
copy(libav, readdirSync(libav).filter((n) => /^libav-.*\.(m?js|wasm)$/.test(n)), path.join(pub, "libav"));

const detector = process.env.FPVNOISE_DETECTOR_DIR ?? path.join(repo, ".cache", "detector");
copy(detector, ["stage1.json", "stage2.json", "stage2.onnx"], path.join(pub, "detector"));


console.log(`copied libav.js from ${libav} and the detector from ${detector}`);
