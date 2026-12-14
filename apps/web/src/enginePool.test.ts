import { describe, expect, it } from "vitest";
import type { WorkerReply, WorkerRequest } from "./engine/protocol.js";
import { createEnginePool, type EngineWorker } from "./enginePool.js";

/** A worker that keeps what it is asked and answers when the test says so. */
class FakeWorker implements EngineWorker {
  onmessage: ((event: { data: WorkerReply }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  readonly asked: WorkerRequest[] = [];
  postMessage(request: WorkerRequest): void {
    this.asked.push(request);
  }
  terminate(): void {}
  answer(id: string, value: unknown = "done"): void {
    this.onmessage?.({ data: { id, ok: true, value } });
  }
}

function pool(size: number): { workers: FakeWorker[]; engine: ReturnType<typeof createEnginePool> } {
  const workers: FakeWorker[] = [];
  const engine = createEnginePool(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  }, size);
  return { workers, engine };
}

const scan = (id: string, path: string): WorkerRequest => ({ id, op: "scan", path, request: { stepMs: 5000, postProcess: { bridgeGapMs: 0, minSegmentMs: 0, padBeforeMs: 0, padAfterMs: 0 } } });

describe("engine pool: scans on several workers", () => {
  it("DET-11: videos scanned at once each get a worker of their own, up to the pool's size", () => {
    const { workers, engine } = pool(3);
    for (const n of [1, 2, 3, 4]) void engine.ask(scan(`s${n}`, `DVR/${n}.mp4`));

    expect(workers.map((w) => w.asked.map((r) => r.id))).toEqual([["s1", "s4"], ["s2"], ["s3"]]);
  });

  it("DET-11: a scan goes to the worker with the fewest scans running", async () => {
    const { workers, engine } = pool(2);
    const first = engine.ask(scan("a", "DVR/a.mp4"));
    void engine.ask(scan("b", "DVR/b.mp4"));
    workers[0]?.answer("a");
    await first;
    void engine.ask(scan("c", "DVR/c.mp4"));

    expect(workers[0]?.asked.map((r) => r.id)).toEqual(["a", "c"]);
  });

  it("DET-07: a cancel reaches the worker running that scan", () => {
    const { workers, engine } = pool(2);
    void engine.ask(scan("a", "DVR/a.mp4"));
    void engine.ask(scan("b", "DVR/b.mp4"));
    void engine.ask({ id: "x", op: "cancel", target: "b" });

    expect(workers[1]?.asked.at(-1)).toMatchObject({ op: "cancel", target: "b" });
    expect(workers[0]?.asked.some((r) => r.op === "cancel")).toBe(false);
  });

  it("LIB-05: everything but scans goes to the first worker, which is started at once", () => {
    const { workers, engine } = pool(4);
    void engine.ask({ id: "p", op: "probe", path: "DVR/a.mp4" });

    expect(workers).toHaveLength(1);
    expect(workers[0]?.asked.map((r) => r.op)).toEqual(["probe"]);
  });

  it("DET-10: a worker that stops fails only what it was doing", async () => {
    const { workers, engine } = pool(2);
    const a = engine.ask(scan("a", "DVR/a.mp4"));
    const b = engine.ask(scan("b", "DVR/b.mp4"));
    workers[1]?.onerror?.({ message: "out of memory" });
    workers[0]?.answer("a", "timeline");

    await expect(b).rejects.toThrow(/out of memory/);
    await expect(a).resolves.toBe("timeline");
  });
});
