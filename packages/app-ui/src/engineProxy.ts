/**
 * The Engine (ADR 0006) as the renderer sees it: every call goes through the preload API to the
 * scan worker. Progress comes back as events; cancelling a signal cancels the work there.
 */
import { ScanCancelledError, type CancelSignal, type Engine } from "@fpvnoise/core";
import type { AppApi } from "./api.js";
import type { AppInfo, WorkProgress } from "./work.js";

export function engineProxy(api: AppApi, info: AppInfo): Engine {
  const listeners = new Map<string, (p: WorkProgress) => void>();
  api.onProgress((id, p) => listeners.get(id)?.(p));

  async function work<T>(uri: string, signal: CancelSignal | undefined, onProgress: (p: WorkProgress) => void, run: (id: string) => Promise<T>): Promise<T> {
    if (signal?.aborted) throw new ScanCancelledError(uri);
    const id = crypto.randomUUID();
    const onAbort = (): void => api.cancel(id);
    listeners.set(id, onProgress);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      return await run(id);
    } catch (e) {
      if (signal?.aborted) throw new ScanCancelledError(uri);
      // IPC wraps errors; keep only the message the worker gave
      throw new Error((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      listeners.delete(id);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  return {
    detectorVersion: info.detectorVersion,
    probe: (uri) => api.probe(uri),
    thumbnail: (uri, atMs) => api.thumbnail(uri, atMs),
    encoders: () => api.encoders(),
    continuity: (a, b) => api.continuity(a, b),
    scan: (uri, o) =>
      work(uri, o.signal, (p) => {
        switch (p.kind) {
          case "scan":
            o.onProgress?.(p.progress);
            break;
          case "segment": // DET-08
            o.onSegment?.(p.segment);
            break;
          default:
            break; // save and preview progress belong to other work
        }
      }, (id) =>
        api.scan(id, uri, { stepMs: o.stepMs, postProcess: o.postProcess }),
      ),
    save: (file, o, signal) =>
      work(file.path, signal, (p) => p.kind === "save" && o.onProgress?.({ file, doneMs: p.doneMs, totalMs: p.totalMs }), (id) =>
        api.save(id, file, { overwrite: o.overwrite, ...(o.encode ? { encode: o.encode } : {}) }),
      ),
  };
}
