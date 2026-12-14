/** The phone's library store (ADR 0006): the shared store over an in-process engine. */
import { createEngine } from "@fpvnoise/core";
import { openLibraryStore, type LibraryStore } from "@fpvnoise/library-store";
import { createCutter } from "./adapters/cutter";
import { createFrameSource } from "./adapters/frameSource";
import { createPersist, files } from "./adapters/storage";
import { bundledDetector } from "./detector";

export async function openStore(): Promise<{ store: LibraryStore; problems: string[] }> {
  const { detector, problem } = await bundledDetector();
  const engine = createEngine({ source: createFrameSource(), cutter: createCutter() }, detector);
  // one video at a time: a phone decodes and runs the model on the same few cores (DET-11)
  const store = await openLibraryStore({ engine, persist: createPersist(), files, caseInsensitivePaths: false, scanConcurrency: 1 });
  return { store, problems: problem ? [problem] : [] };
}
