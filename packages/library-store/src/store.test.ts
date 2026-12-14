import {
  DEFAULT_POST_PROCESS,
  moveStart,
  ScanCancelledError,
  type EncodeOptions,
  type Engine,
  type EngineScanOptions,
  type MediaInfo,
  type OutputFile,
  type Timeline,
} from "@fpvnoise/core";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, openLibraryStore, scanConcurrencyFor, type LibraryStore, type StoreDeps } from "./index.js";

const media = (durationMs: number, recordedAt?: string): MediaInfo => ({
  durationMs, frameDurationMs: 40, width: 1280, height: 960, fps: 25, codec: "h264", container: "mp4", ...(recordedAt ? { recordedAt } : {}),
});

/** Kept ranges per video; the fake engine turns them into a detected timeline. */
type Script = Record<string, { durationMs: number; recordedAt?: string; kept?: [number, number][]; probeError?: string; scanError?: string }>;

interface FakeEngine extends Engine {
  scanned: string[];
  saved: OutputFile[];
  /** The overwrite flag of each save. */
  overwrites: boolean[];
  /** The re-encode choice of each save (OUT-15). */
  encodes: (EncodeOptions | undefined)[];
  /** "A>B" pairs asked about, and the similarity to answer (0.9 when not set). */
  compared: string[];
  similarity: Record<string, number>;
  /** Holds every scan until released, to look at the store mid-scan. */
  hold(): () => void;
  /** Scans running now, and the most that ever ran at once (DET-11). */
  running: number;
  maxRunning: number;
}

function fakeEngine(script: Script, version = "s1+s2"): FakeEngine {
  let gate: Promise<void> | null = null;
  const engine: FakeEngine = {
    detectorVersion: version,
    scanned: [],
    running: 0,
    maxRunning: 0,
    saved: [],
    overwrites: [],
    encodes: [],
    compared: [],
    similarity: {},
    hold() {
      let release = (): void => {};
      gate = new Promise((r) => (release = r));
      return () => {
        gate = null;
        release();
      };
    },
    async probe(uri) {
      const v = script[uri];
      if (!v || v.probeError) throw new Error(`probe failed for ${uri}: ${v?.probeError ?? "no such file"}`);
      return media(v.durationMs, v.recordedAt);
    },
    async scan(uri, o: EngineScanOptions) {
      const v = script[uri] as Script[string];
      engine.running += 1;
      engine.maxRunning = Math.max(engine.maxRunning, engine.running);
      try {
        o.onProgress?.({ phase: "coarse", doneMs: v.durationMs / 2, durationMs: v.durationMs });
        const [first] = v.kept ?? [[0, v.durationMs]];
        if (first) o.onSegment?.({ startMs: first[0], endMs: first[1] });
        if (gate) await gate;
      } finally {
        engine.running -= 1;
      }
      if (o.signal?.aborted) throw new ScanCancelledError(uri);
      if (v.scanError) throw new Error(`scan failed for ${uri}: ${v.scanError}`);
      engine.scanned.push(uri);
      const timeline: Timeline = {
        durationMs: v.durationMs,
        segments: (v.kept ?? [[0, v.durationMs]]).map(([startMs, endMs]) => ({ startMs, endMs, origin: "detected" })),
        scan: { detectorVersion: version, stepMs: o.stepMs, finishedAt: "2026-12-10T00:00:00Z" },
        edited: false,
        raw: (v.kept ?? [[0, v.durationMs]]).map(([startMs, endMs]) => ({ startMs, endMs })),
      };
      o.onProgress?.({ phase: "refine", doneMs: v.durationMs, durationMs: v.durationMs });
      return { media: media(v.durationMs, v.recordedAt), timeline, raw: [], verdicts: [{ timeMs: 0, label: "clean", pNoise: 0.01, stage: "features" }] };
    },
    async save(file, o) {
      engine.overwrites.push(o.overwrite);
      engine.encodes.push(o.encode);
      if (file.path.includes("_exists") && !o.overwrite) throw new Error(`${file.path} exists; not overwritten (OUT-05)`);
      engine.saved.push(file);
      const durationMs = file.parts.reduce((sum, p) => sum + p.endMs - p.startMs, 0);
      return { path: file.path, sizeBytes: durationMs, durationMs }; // one byte per ms
    },
    async encoders() {
      return { h264: "libopenh264" };
    },
    async thumbnail() {
      return { timeMs: 0, width: 1, height: 1, data: new Uint8Array(3) };
    },
    async continuity(a, b) {
      engine.compared.push(`${a}>${b}`);
      return engine.similarity[`${a}>${b}`] ?? 0.9;
    },
  };
  return engine;
}

function deps(engine: Engine, saved: unknown = null, missing: string[] = []): StoreDeps & { writes: unknown[] } {
  const writes: unknown[] = [];
  return {
    engine,
    caseInsensitivePaths: true,
    files: { stat: async (p) => (missing.includes(p) ? null : { sizeBytes: 1_000_000, modifiedAt: "2026-12-01T00:00:00Z" }) },
    persist: { load: async () => saved, save: async (data) => void writes.push(data) },
    writes,
  };
}

const paths = (store: LibraryStore): string[] => store.getSnapshot().videos.map((v) => v.path);
/** Lets every pending promise in the store settle. */
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

const DVR: Script = {
  "D:/dvr/ORQA0010.MP4": { durationMs: 60_000 },
  "D:/dvr/ORQA0009.MP4": { durationMs: 312_000, kept: [[18_040, 222_200], [236_480, 301_120]] },
  "D:/dvr/PICT0047.AVI": { durationMs: 0, probeError: "moov atom not found" },
};

describe("library store (ADR 0006)", () => {
  it("LIB-04, LIB-05, LIB-06: adds videos once, probed, in natural order; a bad file is listed with its error", async () => {
    const store = await openLibraryStore(deps(fakeEngine(DVR)));
    await store.addVideos(["D:/dvr/ORQA0010.MP4", "D:/dvr/ORQA0009.MP4", "D:/dvr/PICT0047.AVI", "d:\\DVR\\orqa0010.mp4"]);

    expect(paths(store)).toEqual(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4", "D:/dvr/PICT0047.AVI"]);
    const [first, , broken] = store.getSnapshot().videos;
    expect(first).toMatchObject({ name: "ORQA0009.MP4", state: "not-scanned", sizeBytes: 1_000_000, media: { durationMs: 312_000 } });
    expect(broken).toMatchObject({ state: "error", error: expect.stringMatching(/moov atom/) });
  });

  it("DET-08: scans one video at a time, showing progress, and keeps the timeline", async () => {
    const engine = fakeEngine(DVR);
    const store = await openLibraryStore(deps(engine));
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
    const release = engine.hold();

    const done = store.scan("all");
    await settle();
    const mid = store.getSnapshot();
    expect(mid.work).toMatchObject({ kind: "scanning", current: "D:/dvr/ORQA0009.MP4", done: 0, total: 2 });
    expect(mid.videos[0]).toMatchObject({ state: "scanning", progress: 0.5 });
    expect(mid.videos[0]?.found).toEqual([{ startMs: 18_040, endMs: expect.any(Number) }]);

    release();
    await done;
    const after = store.getSnapshot();
    expect(after.work).toEqual({ kind: "idle" });
    expect(after.videos[0]).toMatchObject({ state: "scanned", timeline: { segments: [{ startMs: 18_040 }, { startMs: 236_480 }] } });
    expect(after.videos[0]?.found).toBeUndefined();
    expect(after.videos[0]?.verdicts).toHaveLength(1);
    expect(engine.scanned).toEqual(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
  });

  it("DET-11: scans up to scanConcurrency videos at once; each finishes, a failure stays on its video", async () => {
    const five: Script = Object.fromEntries(["A", "B", "C", "D", "E"].map((n) => [`D:/dvr/${n}.MP4`, { durationMs: 60_000, ...(n === "C" ? { scanError: "bad frame" } : {}) }]));
    const engine = fakeEngine(five);
    const store = await openLibraryStore({ ...deps(engine), scanConcurrency: 2 });
    await store.addVideos(Object.keys(five));
    const release = engine.hold();

    const done = store.scan("all");
    await settle();
    const mid = store.getSnapshot();
    expect(mid.videos.filter((v) => v.state === "scanning").map((v) => v.name)).toEqual(["A.MP4", "B.MP4"]);
    expect(mid.work).toMatchObject({ kind: "scanning", current: "D:/dvr/A.MP4", done: 0, total: 5 });

    release();
    await done;
    const after = store.getSnapshot();
    expect(engine.maxRunning).toBe(2);
    expect(after.videos.map((v) => v.state)).toEqual(["scanned", "scanned", "error", "scanned", "scanned"]);
    expect(after.videos[2]?.error).toMatch(/bad frame/);
    expect(after.work).toEqual({ kind: "idle" });
  });

  it("APP-09: a finished scan reports how many videos it scanned, how many failed and how long it took", async () => {
    const three: Script = Object.fromEntries(["A", "B", "C"].map((n) => [`D:/dvr/${n}.MP4`, { durationMs: 60_000, ...(n === "B" ? { scanError: "bad frame" } : {}) }]));
    const engine = fakeEngine(three);
    const clock = [1_000, 13_500];
    const store = await openLibraryStore({ ...deps(engine), scanConcurrency: 2, now: () => clock.shift() ?? 99_999 });
    await store.addVideos(Object.keys(three));
    expect(store.getSnapshot().lastScan).toBeUndefined();

    await store.scan("all");

    expect(store.getSnapshot().lastScan).toEqual({ scanned: 2, failed: 1, cancelled: false, tookMs: 12_500 });
  });

  it("APP-09: a cancelled scan says so, counting only the videos it finished", async () => {
    const three: Script = Object.fromEntries(["A", "B", "C"].map((n) => [`D:/dvr/${n}.MP4`, { durationMs: 60_000 }]));
    const engine = fakeEngine(three);
    const store = await openLibraryStore({ ...deps(engine), now: () => 0 });
    await store.addVideos(Object.keys(three));
    const release = engine.hold();

    const done = store.scan("all");
    await settle();
    store.cancel();
    release();
    await done;

    expect(store.getSnapshot().lastScan).toMatchObject({ scanned: 0, failed: 0, cancelled: true });
  });

  it("DET-11: a video named twice is scanned once, and a concurrency that is no number scans one at a time", async () => {
    const two: Script = { "D:/dvr/A.MP4": { durationMs: 60_000 }, "D:/dvr/B.MP4": { durationMs: 60_000 } };
    const engine = fakeEngine(two);
    const store = await openLibraryStore({ ...deps(engine), scanConcurrency: Number.NaN });
    await store.addVideos(Object.keys(two));

    await store.scan(["D:/dvr/A.MP4", "D:/dvr/A.MP4", "D:/dvr/B.MP4"]);

    expect(engine.maxRunning).toBe(1);
    expect(store.getSnapshot().videos.map((v) => v.state)).toEqual(["scanned", "scanned"]);
    expect(store.getSnapshot().work).toEqual({ kind: "idle" });
  });

  it("DET-11: when a lane fails outside a scan, the store stays busy until every other lane has finished", async () => {
    const three: Script = Object.fromEntries(["A", "B", "C"].map((n) => [`D:/dvr/${n}.MP4`, { durationMs: 60_000 }]));
    const engine = fakeEngine(three);
    const store = await openLibraryStore({ ...deps(engine), scanConcurrency: 2 });
    await store.addVideos(Object.keys(three));
    let broke = false;
    store.subscribe(() => {
      if (broke || store.getSnapshot().videos[1]?.state !== "scanning") return;
      broke = true;
      throw new Error("listener broke");
    });
    const release = engine.hold();

    const done = store.scan("all");
    let runningWhenSettled = -1;
    const settled = done.then(
      () => (runningWhenSettled = engine.running),
      () => (runningWhenSettled = engine.running),
    );
    await settle();
    release();
    await settled;

    expect(runningWhenSettled).toBe(0);
    await expect(done).rejects.toThrow(/listener broke/);
    expect(store.getSnapshot().work).toEqual({ kind: "idle" });
  });

  it("APP-08: the concurrency setting overrides the platform default, is saved, and clearing it goes back", async () => {
    const three: Script = Object.fromEntries(["A", "B", "C"].map((n) => [`D:/dvr/${n}.MP4`, { durationMs: 60_000 }]));
    const engine = fakeEngine(three);
    const d = deps(engine);
    const store = await openLibraryStore({ ...d, scanConcurrency: 3 });
    await store.addVideos(Object.keys(three));
    expect(store.getSnapshot().scanConcurrency).toEqual({ value: 3, platformDefault: 3 });

    store.updateSettings({ scanConcurrency: 1 });
    await store.scan("all");
    expect(engine.maxRunning).toBe(1);
    expect(store.getSnapshot().scanConcurrency).toEqual({ value: 1, platformDefault: 3 });
    expect(JSON.stringify(d.writes.at(-1))).toContain('"scanConcurrency":1');

    store.updateSettings({ scanConcurrency: 0 });
    expect(store.getSnapshot().scanConcurrency).toEqual({ value: 3, platformDefault: 3 });
  });

  it("DET-11: desktop default is min(4, cpuCount / 2), at least one", () => {
    expect([32, 8, 6, 3, 2, 1, 0].map(scanConcurrencyFor)).toEqual([4, 4, 3, 1, 1, 1, 1]);
  });

  it("DET-11: one cancel stops every running scan and starts no more", async () => {
    const five: Script = Object.fromEntries(["A", "B", "C", "D", "E"].map((n) => [`D:/dvr/${n}.MP4`, { durationMs: 60_000 }]));
    const engine = fakeEngine(five);
    const store = await openLibraryStore({ ...deps(engine), scanConcurrency: 2 });
    await store.addVideos(Object.keys(five));
    const release = engine.hold();

    const done = store.scan("all");
    await settle();
    store.cancel();
    release();
    await done;

    expect(engine.scanned).toEqual([]);
    expect(engine.maxRunning).toBe(2);
    expect(store.getSnapshot().videos.map((v) => v.state)).toEqual(Array(5).fill("not-scanned"));
  });

  it("APP-05, DET-07: one cancel stops the batch and keeps the earlier timelines", async () => {
    const engine = fakeEngine(DVR);
    const store = await openLibraryStore(deps(engine));
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
    await store.scan(["D:/dvr/ORQA0009.MP4"]);
    const before = store.getSnapshot().videos[0]?.timeline;
    const release = engine.hold();

    const done = store.scan(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
    await settle();
    store.cancel();
    release();
    await done;

    const s = store.getSnapshot();
    expect(s.work).toEqual({ kind: "idle" });
    expect(s.videos[0]?.timeline).toBe(before);
    expect(s.videos[1]?.state).toBe("not-scanned");
  });

  it("LIB-14: tells how many videos scan all would take, so a UI never offers a scan that does nothing", async () => {
    const store = await openLibraryStore(deps(fakeEngine(DVR)));
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4", "D:/dvr/PICT0047.AVI"]);
    expect(store.getSnapshot().toScan).toBe(2); // the AVI could not be probed
    await store.scan(["D:/dvr/ORQA0009.MP4"]);
    expect(store.getSnapshot().toScan).toBe(1);
    await store.scan("all");
    expect(store.getSnapshot().toScan).toBe(0);
  });

  it("LIB-14: scan all skips videos already scanned by this detector and videos the user edited", async () => {
    const engine = fakeEngine(DVR);
    const store = await openLibraryStore(deps(engine));
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
    await store.scan("all");
    store.edit("D:/dvr/ORQA0010.MP4", (t, frameMs) => moveStart(t, 0, 1_000, frameMs));
    engine.scanned.length = 0;

    await store.scan("all");
    expect(engine.scanned).toEqual([]);
  });

  it("TL-03: edits are undoable, mark the video edited, and redo restores them", async () => {
    const store = await openLibraryStore(deps(fakeEngine(DVR)));
    await store.addVideos(["D:/dvr/ORQA0009.MP4"]);
    await store.scan("all");
    store.select("D:/dvr/ORQA0009.MP4");

    store.edit("D:/dvr/ORQA0009.MP4", (t, frameMs) => moveStart(t, 0, 20_000, frameMs));
    expect(store.getSnapshot().videos[0]).toMatchObject({ state: "edited", timeline: { edited: true, segments: [{ startMs: 20_000 }, {}] } });
    expect(store.getSnapshot().canUndo).toBe(true);

    store.undo();
    expect(store.getSnapshot().videos[0]).toMatchObject({ state: "scanned", timeline: { segments: [{ startMs: 18_040 }, {}] } });
    store.redo();
    expect(store.getSnapshot().videos[0]?.timeline?.segments[0]?.startMs).toBe(20_000);
  });

  it("OUT-01, OUT-05: saves the planned flights, skipping files that exist, and reports both", async () => {
    const engine = fakeEngine({ ...DVR, "D:/dvr/ORQA_exists.MP4": { durationMs: 10_000 } });
    const store = await openLibraryStore(deps(engine));
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA_exists.MP4"]);
    await store.scan("all");

    await store.save("all");
    expect(engine.saved.map((f) => f.path)).toEqual(["D:/dvr/split/ORQA0009_1.MP4", "D:/dvr/split/ORQA0009_2.MP4"]);
    expect(store.getSnapshot().lastSave).toMatchObject({
      written: [{ path: "D:/dvr/split/ORQA0009_1.MP4" }, { path: "D:/dvr/split/ORQA0009_2.MP4" }],
      failed: [{ path: "D:/dvr/split/ORQA_exists_1.MP4", reason: expect.stringMatching(/exists/) }],
    });
  });

  it("OUT-13: totals compare what was written with the sources it came from, each source once", async () => {
    const engine = fakeEngine({ ...DVR, "D:/dvr/ORQA_exists.MP4": { durationMs: 10_000 } });
    const store = await openLibraryStore(deps(engine));
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4", "D:/dvr/ORQA_exists.MP4"]);
    await store.scan("all");
    store.link("D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4");

    await store.save("all");
    // ORQA0009 flight 1, then flight 2 joined with all of ORQA0010; ORQA_exists failed, so it is left out
    expect(store.getSnapshot().lastSave?.totals).toEqual({
      sources: 2,
      sourceBytes: 2_000_000,
      sourceMs: 372_000,
      outputBytes: 328_800,
      keptMs: 328_800,
    });
  });

  it("OUT-02: a plan that cannot be made writes nothing and says why", async () => {
    const engine = fakeEngine(DVR);
    const store = await openLibraryStore(deps(engine));
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
    await store.scan(["D:/dvr/ORQA0009.MP4"]);
    store.link("D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4");

    await store.save("all");
    expect(engine.saved).toEqual([]);
    expect(store.getSnapshot().lastSave).toMatchObject({ planError: expect.stringMatching(/not scanned/) });
  });

  it("LNK-09: refuses a link from a video to itself", async () => {
    const store = await openLibraryStore(deps(fakeEngine(DVR)));
    await store.addVideos(["D:/dvr/ORQA0009.MP4"]);
    expect(() => store.link("D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0009.MP4")).toThrow(/itself/);
  });

  it("LIB-11, LIB-09: saves after every change, and reopens with timelines, links and missing files marked", async () => {
    const d = deps(fakeEngine(DVR));
    const store = await openLibraryStore(d);
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
    await store.scan("all");
    store.link("D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4");
    await settle();

    const saved = d.writes.at(-1);
    expect(saved).toMatchObject({ library: { format: "fpvnoise-library", version: 1 } });

    const reopened = await openLibraryStore(deps(fakeEngine(DVR), saved, ["D:/dvr/ORQA0010.MP4"]));
    const [a, b] = reopened.getSnapshot().videos;
    expect(a).toMatchObject({ state: "scanned", next: "D:/dvr/ORQA0010.MP4", timeline: { segments: [{}, {}] } });
    expect(b).toMatchObject({ state: "missing", timeline: { segments: [{}] } });
  });

  it("LIB-09, LIB-05: a file that cannot be read (a locked drive) is missing on reopen and an error when added", async () => {
    const d = deps(fakeEngine(DVR));
    const store = await openLibraryStore(d);
    await store.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
    await settle();
    // ORQA0009 sits on a drive still locked by BitLocker: stat fails with an OS error, not "not found"
    const locked = async (p: string) => {
      if (p === "D:/dvr/ORQA0009.MP4") throw new Error(`Unknown system error -214427238, stat '${p}'`);
      return { sizeBytes: 1_000_000, modifiedAt: "2026-12-01T00:00:00Z" };
    };

    const reopened = await openLibraryStore({ ...deps(fakeEngine(DVR), d.writes.at(-1)), files: { stat: locked } });
    expect(reopened.getSnapshot().videos.map((v) => v.state)).toEqual(["missing", "not-scanned"]);

    const adding = await openLibraryStore({ ...deps(fakeEngine(DVR)), files: { stat: locked } });
    await adding.addVideos(["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"]);
    expect(adding.getSnapshot().videos).toMatchObject([
      { path: "D:/dvr/ORQA0009.MP4", state: "error", error: expect.stringMatching(/could not be read/) },
      { path: "D:/dvr/ORQA0010.MP4", state: "not-scanned" },
    ]);
  });

  it("tells subscribers about every change, and stops when they unsubscribe", async () => {
    const store = await openLibraryStore(deps(fakeEngine(DVR)));
    let calls = 0;
    const stop = store.subscribe(() => (calls += 1));
    await store.addVideos(["D:/dvr/ORQA0009.MP4"]);
    const seen = calls;
    expect(seen).toBeGreaterThan(0);
    stop();
    store.select("D:/dvr/ORQA0009.MP4");
    expect(calls).toBe(seen);
  });

  it("settings persist and drive the next scan (APP-07)", async () => {
    const d = deps(fakeEngine(DVR));
    const store = await openLibraryStore(d);
    store.updateSettings({ stepMs: 2_000, postProcess: { ...DEFAULT_POST_PROCESS, padBeforeMs: 500 } });
    await settle();
    const reopened = await openLibraryStore(deps(fakeEngine(DVR), d.writes.at(-1)));
    expect(reopened.getSnapshot().settings).toMatchObject({ stepMs: 2_000, postProcess: { padBeforeMs: 500 } });
  });
});

/** A flight that runs off the end of ORQA0009 and on from the start of ORQA0010. */
const SPLIT: Script = {
  "D:/dvr/ORQA0009.MP4": { durationMs: 300_000, kept: [[20_000, 300_000]] },
  "D:/dvr/ORQA0010.MP4": { durationMs: 120_000, kept: [[0, 90_000]] },
};
const [NINE, TEN] = ["D:/dvr/ORQA0009.MP4", "D:/dvr/ORQA0010.MP4"] as const;
const nextOf = (store: LibraryStore, path: string): string | undefined => store.getSnapshot().videos.find((v) => v.path === path)?.next;

describe("auto-linking (05-linking)", () => {
  it("LNK-10: links a split flight once both videos are scanned, whichever is scanned last", async () => {
    const engine = fakeEngine(SPLIT);
    const store = await openLibraryStore(deps(engine));
    await store.addVideos([NINE, TEN]);

    await store.scan([NINE]);
    expect(nextOf(store, NINE)).toBeUndefined(); // LNK-03 needs ORQA0010 scanned too

    await store.scan([TEN]);
    expect(engine.compared).toEqual([`${NINE}>${TEN}`]);
    expect(nextOf(store, NINE)).toBe(TEN);
  });

  it("LNK-04: does not link when the frames either side of the seam differ", async () => {
    const engine = fakeEngine(SPLIT);
    engine.similarity[`${NINE}>${TEN}`] = 0.3;
    const store = await openLibraryStore(deps(engine));
    await store.addVideos([NINE, TEN]);
    await store.scan("all");
    expect(nextOf(store, NINE)).toBeUndefined();
  });

  it("LNK-06: frames that match but recordings an hour apart are linked as a join to check, until the user keeps it", async () => {
    const apart: Script = {
      [NINE]: { ...SPLIT[NINE], recordedAt: "2020-06-30T20:18:10.000Z" } as Script[string],
      [TEN]: { ...SPLIT[TEN], recordedAt: "2020-06-30T21:23:11.000Z" } as Script[string],
    };
    const engine = fakeEngine(apart);
    const d = deps(engine);
    const store = await openLibraryStore(d);
    await store.addVideos([NINE, TEN]);

    await store.scan("all");
    const nine = (): ReturnType<LibraryStore["getSnapshot"]>["videos"][number] | undefined => store.getSnapshot().videos.find((v) => v.path === NINE);
    expect(nine()).toMatchObject({ next: TEN, checkNext: { kind: "recordedApart", gapMs: 3_601_000 } });
    expect(JSON.stringify(d.writes.at(-1))).toContain('"checkNext"');

    expect(() => store.link(NINE, NINE)).toThrow(/itself/);
    store.select(NINE); // a new snapshot, to see the entry as it now is
    expect(nine()?.checkNext).toBeDefined(); // a refused link changes nothing

    store.keepLink(NINE);
    expect(nine()?.next).toBe(TEN);
    expect(nine()?.checkNext).toBeUndefined();
  });

  it("LNK-06: close frames from recordings that follow on are joined; with nothing to go on, they are not", async () => {
    const following: Script = {
      [NINE]: { ...SPLIT[NINE], recordedAt: "2020-06-30T20:18:10.000Z" } as Script[string],
      [TEN]: { ...SPLIT[TEN], recordedAt: "2020-06-30T20:23:11.000Z" } as Script[string],
    };
    for (const [script, linked] of [[following, TEN], [SPLIT, undefined]] as const) {
      const engine = fakeEngine(script);
      engine.similarity[`${NINE}>${TEN}`] = 0.62;
      const store = await openLibraryStore(deps(engine));
      await store.addVideos([NINE, TEN]);
      await store.scan("all");
      expect(nextOf(store, NINE)).toBe(linked);
    }
  });

  it("LNK-09: linking by hand is never a join to check", async () => {
    const store = await openLibraryStore(deps(fakeEngine(SPLIT)));
    await store.addVideos([NINE, TEN]);
    store.link(NINE, TEN);
    expect(store.getSnapshot().videos[0]?.checkNext).toBeUndefined();
  });

  it("LNK-10: auto-linking can be turned off, and the setting persists", async () => {
    const engine = fakeEngine(SPLIT);
    const d = deps(engine);
    const store = await openLibraryStore(d);
    expect(store.getSnapshot().settings.autoLink).toBe(true);
    store.updateSettings({ autoLink: false });
    await store.addVideos([NINE, TEN]);
    await store.scan("all");
    expect(nextOf(store, NINE)).toBeUndefined();
    expect(engine.compared).toEqual([]);

    await settle();
    const reopened = await openLibraryStore(deps(fakeEngine(SPLIT), d.writes.at(-1)));
    expect(reopened.getSnapshot().settings.autoLink).toBe(false);
  });

  it("a failed comparison leaves the videos unlinked and the scan intact", async () => {
    const engine = fakeEngine(SPLIT);
    engine.continuity = async () => {
      throw new Error("no frame at 0 ms");
    };
    const store = await openLibraryStore(deps(engine));
    await store.addVideos([NINE, TEN]);
    await store.scan("all");
    expect(nextOf(store, NINE)).toBeUndefined();
    expect(store.getSnapshot().videos.map((v) => v.state)).toEqual(["scanned", "scanned"]);
  });
});

describe("settings (APP-07, APP-08)", () => {
  // two kept ranges a second apart: the default 1.5 s bridge would join them, a 0.5 s one would not
  const GAPPY: Script = { "D:/dvr/ORQA0001.MP4": { durationMs: 100_000, kept: [[10_000, 50_000], [51_000, 90_000]] } };
  const ONE = "D:/dvr/ORQA0001.MP4";
  const segmentsOf = (store: LibraryStore): string[] =>
    (store.getSnapshot().videos[0]?.timeline?.segments ?? []).map((s) => `${s.startMs}-${s.endMs}`);

  it("DET-04: new post-processing re-applies to scanned videos without a scan, and survives a restart", async () => {
    const engine = fakeEngine(GAPPY);
    const d = deps(engine);
    const store = await openLibraryStore(d);
    await store.addVideos([ONE]);
    await store.scan([ONE]);

    store.updateSettings({ postProcess: { ...DEFAULT_POST_PROCESS, bridgeGapMs: 1_500 } });
    expect(segmentsOf(store)).toEqual(["10000-90000"]);
    store.updateSettings({ postProcess: { ...DEFAULT_POST_PROCESS, bridgeGapMs: 500, padBeforeMs: 500 } });
    expect(segmentsOf(store)).toEqual(["9500-50000", "50500-90000"]);
    expect(engine.scanned).toEqual([ONE]);

    await settle();
    const reopened = await openLibraryStore(deps(fakeEngine(GAPPY), d.writes.at(-1)));
    reopened.updateSettings({ postProcess: { ...DEFAULT_POST_PROCESS, bridgeGapMs: 1_500 } });
    expect(segmentsOf(reopened)).toEqual(["10000-90000"]);
  });

  it("TL-03: a video the user edited keeps its edits when settings change", async () => {
    const store = await openLibraryStore(deps(fakeEngine(GAPPY)));
    await store.addVideos([ONE]);
    await store.scan([ONE]);
    store.edit(ONE, (t, f) => moveStart(t, 0, 20_000, f));
    const before = segmentsOf(store);
    store.updateSettings({ postProcess: { ...DEFAULT_POST_PROCESS, bridgeGapMs: 0 } });
    expect(segmentsOf(store)).toEqual(before);
  });

  it("OUT-04, OUT-05: saving follows the name pattern and the overwrite setting", async () => {
    const engine = fakeEngine(GAPPY);
    const store = await openLibraryStore(deps(engine));
    await store.addVideos([ONE]);
    await store.scan([ONE]);
    store.updateSettings({ namePattern: "{name}_exists_{n}", overwrite: true });
    await store.save([ONE]);
    // the fake scan keeps both ranges as they are: two flights
    expect(engine.saved.map((f) => f.path)).toEqual(["D:/dvr/split/ORQA0001_exists_1.MP4", "D:/dvr/split/ORQA0001_exists_2.MP4"]);
    expect(engine.overwrites).toEqual([true, true]);
    expect(store.getSnapshot().lastSave?.failed).toEqual([]);
  });

  it("OUT-15: with re-encoding on, saves MP4 files with the chosen codec, height and bitrate; the choice persists", async () => {
    const engine = fakeEngine(GAPPY);
    const d = deps(engine);
    const store = await openLibraryStore(d);
    await store.addVideos([ONE]);
    await store.scan([ONE]);
    expect(store.getSnapshot().settings.encode).toEqual({ enabled: false, codec: "h264", maxHeight: null, videoKbps: 4_000 });

    store.updateSettings({ encode: { enabled: true, codec: "av1", maxHeight: 720, videoKbps: 2_500 } });
    await store.save([ONE]);
    expect(engine.saved.map((f) => f.path)).toEqual(["D:/dvr/split/ORQA0001_1.mp4", "D:/dvr/split/ORQA0001_2.mp4"]);
    expect(engine.encodes).toEqual([{ codec: "av1", maxHeight: 720, videoKbps: 2_500 }, { codec: "av1", maxHeight: 720, videoKbps: 2_500 }]);

    const reopened = await openLibraryStore(deps(fakeEngine(GAPPY), d.writes.at(-1)));
    expect(reopened.getSnapshot().settings.encode).toEqual({ enabled: true, codec: "av1", maxHeight: 720, videoKbps: 2_500 });
  });

  it("OUT-15: stream copy passes no encode choice, and a bad one on disk falls back to the default", async () => {
    const engine = fakeEngine(GAPPY);
    const store = await openLibraryStore(deps(engine, { settings: { encode: { enabled: "yes", codec: "x265", maxHeight: -1, videoKbps: "fast" } } }));
    expect(store.getSnapshot().settings.encode).toEqual({ enabled: false, codec: "h264", maxHeight: null, videoKbps: 4_000 });
    await store.addVideos([ONE]);
    await store.scan([ONE]);
    await store.save([ONE]);
    expect(engine.saved.map((f) => f.path)).toEqual(["D:/dvr/split/ORQA0001_1.MP4", "D:/dvr/split/ORQA0001_2.MP4"]);
    expect(engine.encodes).toEqual([undefined, undefined]);
  });

  it("OUT-04, OUT-15: the plan a UI shows names the files exactly as saving writes them", async () => {
    const engine = fakeEngine(GAPPY);
    const store = await openLibraryStore(deps(engine));
    await store.addVideos([ONE]);
    await store.scan([ONE]);
    store.updateSettings({ namePattern: "flight {n} {name}", outputDir: "E:/flights", encode: { ...DEFAULT_SETTINGS.encode, enabled: true } });

    const shown = store.plan([ONE]);
    await store.save([ONE]);
    expect(shown.ok && shown.files).toEqual(engine.saved);
    expect(engine.saved.map((f) => f.path)).toEqual(["E:/flights/flight 1 ORQA0001.mp4", "E:/flights/flight 2 ORQA0001.mp4"]);
  });

  it("OUT-18: a flight left out is not saved, keeps the others' names, is no edit, and survives a restart", async () => {
    const engine = fakeEngine(GAPPY);
    const d = deps(engine);
    const store = await openLibraryStore(d);
    await store.addVideos([ONE]);
    await store.scan([ONE]);

    store.skipFlight(ONE, 10_000, true);
    const shown = store.plan([ONE], { includeSkipped: true });
    expect(shown.ok && shown.files.map((f) => [f.path, f.skipped ?? false])).toEqual([
      ["D:/dvr/split/ORQA0001_1.MP4", true],
      ["D:/dvr/split/ORQA0001_2.MP4", false],
    ]);
    expect(store.getSnapshot().videos[0]?.state).toBe("scanned");
    await store.save([ONE]);
    expect(engine.saved.map((f) => f.path)).toEqual(["D:/dvr/split/ORQA0001_2.MP4"]);

    const reopened = await openLibraryStore(deps(fakeEngine(GAPPY), d.writes.at(-1)));
    const again = reopened.plan("all");
    expect(again.ok && again.files.map((f) => f.path)).toEqual(["D:/dvr/split/ORQA0001_2.MP4"]);
    reopened.skipFlight(ONE, 10_000, false);
    const back = reopened.plan("all");
    expect(back.ok && back.files).toHaveLength(2);
  });

  it("OUT-03: an empty output folder goes back to split/ next to each video", async () => {
    const store = await openLibraryStore(deps(fakeEngine(GAPPY)));
    store.updateSettings({ outputDir: "E:/flights" });
    expect(store.getSnapshot().settings.outputDir).toBe("E:/flights");
    store.updateSettings({ outputDir: "" });
    expect("outputDir" in store.getSnapshot().settings).toBe(false);
  });
});
