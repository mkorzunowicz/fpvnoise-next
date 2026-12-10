import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // the scan worker runs in its own utilityProcess (docs/agents/electron.md)
        input: { index: resolve("src/main/index.ts"), worker: resolve("src/worker/index.ts") },
      },
    },
  },
  preload: {
    build: {
      // a sandboxed preload must be CommonJS
      rollupOptions: { input: { index: resolve("src/preload/index.ts") }, output: { format: "cjs", entryFileNames: "[name].cjs" } },
    },
  },
  renderer: {
    root: resolve("src/renderer"),
    build: { rollupOptions: { input: { index: resolve("src/renderer/index.html") } } },
    plugins: [react()],
  },
});
