/**
 * The engine's workers (DET-11). One worker runs one thread: libav.js's calls, the decoders' YUV
 * conversion and stage 1 all queue on it, so two videos in one worker take as long as one after
 * the other. Each video being scanned gets a worker of its own, started when first needed; the
 * first worker also answers everything else (probe, thumbnails, saving).
 */
import type { WorkProgress } from "@fpvnoise/app-ui";
import type { WorkerReply, WorkerRequest } from "./engine/protocol.js";

/** What the pool needs of a Worker. */
export interface EngineWorker {
  postMessage(request: WorkerRequest): void;
  onmessage: ((event: { data: WorkerReply }) => void) | null;
  onerror: ((event: { message: string }) => void) | null;
  terminate(): void;
}

export interface EnginePool {
  /** Sends `request` to the worker that should do it; resolves with its answer. */
  ask(request: WorkerRequest): Promise<unknown>;
  onProgress(listener: (id: string, progress: WorkProgress) => void): () => void;
}

interface Slot {
  worker: EngineWorker;
  scans: number;
}

export function createEnginePool(spawn: () => EngineWorker, size: number): EnginePool {
  const slots: Slot[] = [];
  const pending = new Map<string, { slot: Slot; scan: boolean; resolve(v: unknown): void; reject(e: Error): void }>();
  const listeners = new Set<(id: string, progress: WorkProgress) => void>();

  const start = (): Slot => {
    const slot: Slot = { worker: spawn(), scans: 0 };
    const settle = (id: string): ReturnType<typeof pending.get> => {
      const waiting = pending.get(id);
      pending.delete(id);
      if (waiting?.scan) waiting.slot.scans--;
      return waiting;
    };
    slot.worker.onmessage = ({ data: message }) => {
      if ("progress" in message) {
        for (const l of listeners) l(message.id, message.progress);
        return;
      }
      const waiting = settle(message.id);
      if (!waiting) return;
      if (message.ok) waiting.resolve(message.value);
      else waiting.reject(new Error(message.cancelled ? `cancelled: ${message.error}` : message.error));
    };
    slot.worker.onerror = (e) => {
      for (const [id, w] of [...pending]) if (w.slot === slot) settle(id)?.reject(new Error(`the engine stopped: ${e.message}`));
    };
    slots.push(slot);
    return slot;
  };
  start();

  const slotFor = (request: WorkerRequest): Slot | undefined => {
    if (request.op === "cancel") return pending.get(request.target)?.slot;
    if (request.op !== "scan") return slots[0];
    const idlest = slots.reduce((a, b) => (b.scans < a.scans ? b : a));
    return idlest.scans > 0 && slots.length < size ? start() : idlest;
  };

  return {
    ask(request) {
      const slot = slotFor(request);
      // a cancel for something already finished has nothing to stop
      if (!slot) return Promise.resolve(null);
      return new Promise((resolve, reject) => {
        const scan = request.op === "scan";
        if (scan) slot.scans++;
        pending.set(request.id, { slot, scan, resolve, reject });
        slot.worker.postMessage(request);
      });
    },
    onProgress(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
