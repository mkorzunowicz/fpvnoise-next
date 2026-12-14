import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  worker: { format: "es" },
  // prebundling would move onnxruntime-web away from its wasm
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  // the shared screens are workspace source (packages/app-ui)
  server: { fs: { allow: ["../.."] } },
});
