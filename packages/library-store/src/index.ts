/**
 * The library store (ADR 0006): the library and the work on it, observed by every UI. Platform-free
 * and React-free: a UI reads immutable snapshots (`subscribe` + `getSnapshot`, the shape
 * `useSyncExternalStore` expects) and calls the commands. Specs: 01-library, 02-detection,
 * 04-timeline, 05-linking, 06-output, 07-desktop-app.
 */
import {
  DEFAULT_NAME_PATTERN,
  DEFAULT_POST_PROCESS,
  decideJoin,
  type JoinCheck,
  naturalCompare,
  parseLibraryFile,
  planOutput,
  proposeLinks,
  samePath,
  setSkipped,
  toTimeline,
  VIDEO_CODECS,
  type EncodeOptions,
  type CancelSignal,
  type Engine,
  type EntryState,
  type LibraryEntry,
  type LibraryFile,
  type MediaInfo,
  type OutputPlan,
  type PostProcessSettings,
  type SaveResult,
  type RawSegment,
  type ScanVerdict,
  type Timeline,
  type VideoCodec,
} from "@fpvnoise/core";

export * from "./geometry.js";
export * from "./format.js";
export * from "./list.js";
export * from "./strip.js";

export interface FileStat {
  sizeBytes: number;
  modifiedAt: string;
}

export interface StoreDeps {
  engine: Engine;
  /** Where the library and settings live between runs (LIB-11, LIB-15, APP-07). */
  persist: { load(): Promise<unknown>; save(data: unknown): Promise<void> };
  /** Null when the file is gone (LIB-09); may throw when it cannot be read (a locked or unplugged drive). */
  files: { stat(path: string): Promise<FileStat | null> };
  /** Windows and macOS file systems ignore case in paths (LIB-04). */
  caseInsensitivePaths: boolean;
  /** DET-11: videos scanned at once; 1 when left out. Desktop apps pass `scanConcurrencyFor(cpus)`. */
  scanConcurrency?: number;
  /** Milliseconds, for how long a scan took (APP-09); `Date.now` when left out. */
  now?: () => number;
}

/** DET-11: how many videos a desktop scans at once, from its CPU count. Each scan runs FFmpeg processes besides its share of the classifier. */
export const scanConcurrencyFor = (cpuCount: number): number => Math.max(1, Math.min(4, Math.floor(cpuCount / 2)));

export interface Settings {
  stepMs: number;
  postProcess: PostProcessSettings;
  /** LNK-10: link split flights after each scan. */
  autoLink: boolean;
  /** OUT-03: instead of `split/` next to each video; "" in updateSettings goes back to that. */
  outputDir?: string;
  /** OUT-04: {name} and {n}; checked by the plan. */
  namePattern: string;
  /** OUT-05: replace existing files instead of skipping them. */
  overwrite: boolean;
  /** OUT-15: re-encode instead of stream copy; kept while off, so turning it on again restores the choice. */
  encode: EncodeSetting;
  /** APP-08, DET-11: videos scanned at once; left out, the platform default. 0 in updateSettings goes back to it. */
  scanConcurrency?: number;
}

/** OUT-15. `maxHeight: null` keeps the source's height. */
export interface EncodeSetting {
  enabled: boolean;
  codec: VideoCodec;
  maxHeight: number | null;
  videoKbps: number;
}

export const DEFAULT_SETTINGS: Settings = {
  stepMs: 5_000,
  postProcess: DEFAULT_POST_PROCESS,
  autoLink: true,
  namePattern: DEFAULT_NAME_PATTERN,
  overwrite: false,
  encode: { enabled: false, codec: "h264", maxHeight: null, videoKbps: 4_000 },
};

export interface VideoView {
  path: string;
  name: string;
  state: EntryState;
  sizeBytes: number;
  media?: MediaInfo;
  timeline?: Timeline;
  next?: string;
  /** LNK-06: why the automatic join to `next` should be checked. */
  checkNext?: JoinCheck;
  error?: string;
  /** DET-08: kept ranges found so far, while scanning. */
  found?: readonly RawSegment[];
  /** 0-1 while scanning. */
  progress?: number;
  /** The last scan's verdicts, for the confidence strip (TL-08). Not saved. */
  verdicts?: readonly ScanVerdict[];
  /** A new scan is worth offering: the detector changed, or the file did (LIB-13, LIB-14). */
  rescanOffered: boolean;
}

export type Work = { kind: "idle" } | { kind: "scanning" | "saving"; current: string | null; done: number; total: number };

export interface SaveReport {
  written: SaveResult[];
  failed: { path: string; reason: string }[];
  /** OUT-02: the plan could not be made, so nothing was written. */
  planError?: string;
  /** OUT-13: the written files against the source videos they came from, each source counted once. */
  totals?: SaveTotals;
}

/** APP-09: what the last scan did, shown when it ends. */
export interface ScanReport {
  scanned: number;
  failed: number;
  cancelled: boolean;
  tookMs: number;
}

export interface SaveTotals {
  sources: number;
  sourceBytes: number;
  sourceMs: number;
  outputBytes: number;
  keptMs: number;
}

export interface LibrarySnapshot {
  videos: readonly VideoView[];
  selected: string | null;
  work: Work;
  settings: Settings;
  detectorVersion: string;
  canUndo: boolean;
  canRedo: boolean;
  /** How many videos `scan("all")` would scan (LIB-14): 0 means it has nothing to do. */
  toScan: number;
  /** APP-08: videos scanned at once, and what the platform would pick (DET-11). */
  scanConcurrency: { value: number; platformDefault: number };
  lastSave?: SaveReport;
  lastScan?: ScanReport;
  /** The last failure to save the library itself. */
  persistError?: string;
}

export type TimelineEdit = (timeline: Timeline, frameMs: number) => Timeline | null;

export interface LibraryStore {
  getSnapshot(): LibrarySnapshot;
  subscribe(listener: () => void): () => void;
  /** Probes and adds videos not in the library yet (LIB-04, LIB-05). Folders are expanded by the platform. */
  addVideos(paths: readonly string[]): Promise<void>;
  /** Never touches the files (LIB-10). */
  remove(paths: readonly string[]): void;
  select(path: string | null): void;
  /** LNK-06: the user checked an automatic join and keeps it. */
  keepLink(path: string): void;
  /** "all" skips videos scanned by this detector and videos the user edited (LIB-14). Rejects while work runs. */
  scan(target: readonly string[] | "all"): Promise<void>;
  /** Stops the running scan or save; finished results stay (APP-05, DET-07, OUT-12). */
  cancel(): void;
  /** One undoable change to a video's timeline (TL-03), with a core timeline operation. */
  edit(path: string, change: TimelineEdit): void;
  undo(): void;
  redo(): void;
  /** LNK-09: `next` null unlinks. */
  link(path: string, next: string | null): void;
  /** Plans and writes the flights touching `target` (OUT-01). Existing files are skipped unless `overwrite`, which defaults to the setting (OUT-05). */
  save(target: readonly string[] | "all", options?: { overwrite?: boolean }): Promise<void>;
  /** The files `save(target)` would write, named by the current settings: what a UI shows before saving. */
  plan(target: readonly string[] | "all", options?: { includeSkipped?: boolean }): OutputPlan;
  /** OUT-18: leaves the flight starting at `startMs` in `path` out of saving, or takes it back. No timeline edit. */
  skipFlight(path: string, startMs: number, skip: boolean): void;
  updateSettings(change: Partial<Settings>): void;
}

interface Item {
  entry: LibraryEntry;
  missing: boolean;
  changedOnDisk: boolean;
  scanning: boolean;
  progress?: number;
  found?: RawSegment[];
  verdicts?: readonly ScanVerdict[];
  undo: Timeline[];
  redo: Timeline[];
}

/** A cancel signal without platform types: the core and store run on Hermes too. */
function cancelSource(): { signal: CancelSignal; cancel(): void } {
  const listeners = new Set<() => void>();
  const signal = {
    aborted: false,
    addEventListener: (_: "abort", l: () => void) => void listeners.add(l),
    removeEventListener: (_: "abort", l: () => void) => void listeners.delete(l),
  };
  return {
    signal,
    cancel() {
      if (signal.aborted) return;
      signal.aborted = true;
      for (const l of listeners) l();
    },
  };
}

const nameOf = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function parseEncode(value: unknown): EncodeSetting {
  const o = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS.encode;
  const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
  return {
    enabled: o["enabled"] === true,
    codec: VIDEO_CODECS.find((c) => c === o["codec"]) ?? d.codec,
    maxHeight: positive(o["maxHeight"]) ? Math.round(o["maxHeight"]) : null,
    videoKbps: positive(o["videoKbps"]) ? Math.round(o["videoKbps"]) : d.videoKbps,
  };
}

function parseSettings(value: unknown): Settings {
  const o = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const pp = (typeof o["postProcess"] === "object" && o["postProcess"] !== null ? o["postProcess"] : {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback);
  const d = DEFAULT_SETTINGS.postProcess;
  return {
    stepMs: num(o["stepMs"], DEFAULT_SETTINGS.stepMs) || DEFAULT_SETTINGS.stepMs,
    postProcess: {
      bridgeGapMs: num(pp["bridgeGapMs"], d.bridgeGapMs),
      minSegmentMs: num(pp["minSegmentMs"], d.minSegmentMs),
      padBeforeMs: num(pp["padBeforeMs"], d.padBeforeMs),
      padAfterMs: num(pp["padAfterMs"], d.padAfterMs),
    },
    autoLink: typeof o["autoLink"] === "boolean" ? o["autoLink"] : DEFAULT_SETTINGS.autoLink,
    namePattern: typeof o["namePattern"] === "string" && o["namePattern"] ? o["namePattern"] : DEFAULT_SETTINGS.namePattern,
    overwrite: o["overwrite"] === true,
    encode: parseEncode(o["encode"]),
    ...(typeof o["outputDir"] === "string" && o["outputDir"] ? { outputDir: o["outputDir"] } : {}),
    ...(typeof o["scanConcurrency"] === "number" && o["scanConcurrency"] >= 1 ? { scanConcurrency: Math.floor(o["scanConcurrency"]) } : {}),
  };
}

/** The engine's encode option for a setting: none when re-encoding is off. */
function encodeOptions(e: EncodeSetting): { encode?: EncodeOptions } {
  if (!e.enabled) return {};
  return { encode: { codec: e.codec, videoKbps: e.videoKbps, ...(e.maxHeight !== null ? { maxHeight: e.maxHeight } : {}) } };
}

export async function openLibraryStore(deps: StoreDeps): Promise<LibraryStore> {
  const { engine, persist, files } = deps;
  const same = (a: string, b: string): boolean => samePath(a, b, { caseInsensitive: deps.caseInsensitivePaths });
  const platformConcurrency = Number.isFinite(deps.scanConcurrency) ? Math.max(1, Math.floor(deps.scanConcurrency as number)) : 1;

  let items: Item[] = [];
  let selected: string | null = null;
  let settings: Settings = DEFAULT_SETTINGS;
  let work: Work = { kind: "idle" };
  let running: { cancel(): void } | null = null;
  let lastSave: SaveReport | undefined;
  let lastScan: ScanReport | undefined;
  const now = deps.now ?? Date.now;
  let persistError: string | undefined;
  const listeners = new Set<() => void>();
  let snapshot: LibrarySnapshot | null = null;

  const find = (path: string): Item | undefined => items.find((i) => same(i.entry.path, path));
  const sort = (): void => {
    items = [...items].sort((a, b) => naturalCompare(nameOf(a.entry.path), nameOf(b.entry.path)) || naturalCompare(a.entry.path, b.entry.path));
  };

  const stateOf = (i: Item): EntryState => {
    if (i.scanning) return "scanning";
    if (i.missing) return "missing";
    if (i.entry.error !== undefined) return "error";
    if (i.entry.timeline) return i.entry.timeline.edited ? "edited" : "scanned";
    return "not-scanned";
  };

  const view = (i: Item): VideoView => {
    const e = i.entry;
    const outdated = e.timeline?.scan !== undefined && e.timeline.scan.detectorVersion !== engine.detectorVersion;
    return {
      path: e.path,
      name: nameOf(e.path),
      state: stateOf(i),
      sizeBytes: e.sizeBytes,
      ...(e.media ? { media: e.media } : {}),
      ...(e.timeline ? { timeline: e.timeline } : {}),
      ...(e.next !== undefined ? { next: e.next } : {}),
      ...(e.checkNext !== undefined ? { checkNext: e.checkNext } : {}),
      ...(e.error !== undefined ? { error: e.error } : {}),
      ...(i.progress !== undefined ? { progress: i.progress } : {}),
      ...(i.found !== undefined ? { found: [...i.found] } : {}),
      ...(i.verdicts ? { verdicts: i.verdicts } : {}),
      rescanOffered: Boolean(e.timeline) && (outdated || i.changedOnDisk),
    };
  };

  const planFor = (target: readonly string[] | "all", o: { includeSkipped?: boolean } = {}): OutputPlan =>
    planOutput(
      items.map((i) => i.entry),
      {
        ...(settings.outputDir ? { outputDir: settings.outputDir } : {}),
        namePattern: settings.namePattern,
        ...(settings.encode.enabled ? { extension: ".mp4" } : {}), // OUT-15: re-encoded files are MP4
        ...(target === "all" ? {} : { only: target.map((p) => find(p)?.entry.path ?? p) }),
        ...(o.includeSkipped ? { includeSkipped: true } : {}),
      },
    );

  const libraryFile = (): LibraryFile => ({ format: "fpvnoise-library", version: 1, entries: items.map((i) => i.entry) });

  // LIB-11: save after every change; a change during a save is saved right after it, no timers
  let saving = false;
  let dirty = false;
  const save = async (): Promise<void> => {
    if (saving) {
      dirty = true;
      return;
    }
    saving = true;
    try {
      do {
        dirty = false;
        try {
          await persist.save({ library: libraryFile(), settings });
          persistError = undefined;
        } catch (e) {
          persistError = message(e);
        }
      } while (dirty);
    } finally {
      saving = false;
    }
  };

  const changed = (options: { persist?: boolean } = {}): void => {
    snapshot = null;
    if (options.persist) void save();
    for (const l of [...listeners]) l();
  };

  // load what was saved; files gone or changed since are marked, never dropped (LIB-09, LIB-13)
  const saved = (await persist.load()) as Record<string, unknown> | null;
  if (saved && typeof saved === "object") {
    settings = parseSettings(saved["settings"]);
    if (saved["library"] !== undefined) {
      const library = parseLibraryFile(saved["library"]);
      items = await Promise.all(
        library.entries.map(async (entry): Promise<Item> => {
          // a file that cannot be read (a locked drive) is missing, not a library that fails to open
          const stat = await files.stat(entry.path).catch(() => null);
          return {
            entry,
            missing: stat === null,
            changedOnDisk: stat !== null && (stat.sizeBytes !== entry.sizeBytes || stat.modifiedAt !== entry.modifiedAt),
            scanning: false,
            undo: [],
            redo: [],
          };
        }),
      );
      sort();
    }
  }

  const busy = (): void => {
    if (work.kind !== "idle") throw new Error(`already ${work.kind}; cancel it or wait`);
  };

  const selectedItem = (): Item | undefined => (selected === null ? undefined : find(selected));

  // LIB-14: "all" means not scanned yet, or scanned by another detector and not edited since
  const wantsScan = (i: Item): boolean => {
    const t = i.entry.timeline;
    return !i.missing && i.entry.media !== undefined && (!t || (!t.edited && t.scan?.detectorVersion !== engine.detectorVersion));
  };

  // LNK-10: after a scan, link the video to a scanned neighbour when the flight runs through the
  // seam (LNK-01 to LNK-03) and the frames either side of it agree (LNK-04)
  const autoLink = async (path: string, signal: CancelSignal): Promise<void> => {
    if (!settings.autoLink) return;
    const proposals = proposeLinks(items.map((i) => i.entry), path, {
      bridgeGapMs: settings.postProcess.bridgeGapMs,
      caseInsensitive: deps.caseInsensitivePaths,
    });
    for (const { from, to } of proposals) {
      if (signal.aborted) return;
      let similarity: number;
      try {
        similarity = await engine.continuity(from, to, signal);
      } catch {
        continue; // no evidence, no link; the scan itself stands
      }
      const a = find(from);
      const b = find(to);
      // re-checked: the library may have changed while the frames were read
      if (!a || !b || a.entry.next !== undefined) continue;
      if (items.some((i) => i.entry.next !== undefined && same(i.entry.next, to))) continue;
      // LNK-04, LNK-06: the frames at the seam and the recording times decide
      const decision = decideJoin(similarity, a.entry, b.entry);
      if (decision.kind === "none") continue;
      a.entry.next = b.entry.path;
      if (decision.kind === "check") a.entry.checkNext = decision.reason;
    }
  };

  return {
    getSnapshot() {
      if (!snapshot) {
        const s = selectedItem();
        snapshot = {
          videos: items.map(view),
          selected,
          work,
          settings,
          detectorVersion: engine.detectorVersion,
          canUndo: (s?.undo.length ?? 0) > 0,
          canRedo: (s?.redo.length ?? 0) > 0,
          toScan: items.filter(wantsScan).length,
          scanConcurrency: { value: settings.scanConcurrency ?? platformConcurrency, platformDefault: platformConcurrency },
          ...(lastSave ? { lastSave } : {}),
          ...(lastScan ? { lastScan } : {}),
          ...(persistError !== undefined ? { persistError } : {}),
        };
      }
      return snapshot;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    async addVideos(paths) {
      const fresh: string[] = [];
      for (const p of paths) if (!find(p) && !fresh.some((f) => same(f, p))) fresh.push(p);
      const added = await Promise.all(
        fresh.map(async (path): Promise<Item> => {
          const entry: LibraryEntry = { path, sizeBytes: 0, modifiedAt: "" };
          try {
            const stat = await files.stat(path).catch((e: unknown) => {
              throw new Error(`${path} could not be read: ${message(e)}`); // a locked or unplugged drive
            });
            if (!stat) throw new Error(`${path} was not found`);
            entry.sizeBytes = stat.sizeBytes;
            entry.modifiedAt = stat.modifiedAt;
            entry.media = await engine.probe(path);
          } catch (e) {
            entry.error = message(e); // LIB-05: listed with its error, the rest still added
          }
          return { entry, missing: false, changedOnDisk: false, scanning: false, undo: [], redo: [] };
        }),
      );
      items = [...items, ...added.filter((a) => !find(a.entry.path))];
      sort();
      changed({ persist: true });
    },

    remove(paths) {
      items = items.filter((i) => !paths.some((p) => same(p, i.entry.path)));
      for (const i of items) if (i.entry.next !== undefined && !find(i.entry.next)) unlink(i.entry);
      if (selected !== null && !find(selected)) selected = null;
      changed({ persist: true });
    },

    select(path) {
      selected = path === null ? null : (find(path)?.entry.path ?? null);
      changed();
    },

    async scan(target) {
      busy();
      const queue = [...new Set((target === "all"
        ? items.filter(wantsScan)
        : target.map(find).filter((i): i is Item => i !== undefined && !i.missing)
      ).map((i) => i.entry.path))];
      if (queue.length === 0) return;

      const source = cancelSource();
      running = source;
      const startedAt = now();
      const report = { scanned: 0, failed: 0 };
      // DET-11: up to scanConcurrency videos at once, started in library order (DET-09)
      const active: string[] = [];
      let finished = 0;
      const showWork = (): void => {
        work = { kind: "scanning", current: active[0] ?? null, done: finished, total: queue.length };
      };
      const scanOne = async (path: string): Promise<void> => {
        const item = find(path);
        if (!item) {
          finished += 1; // removed meanwhile
          return;
        }
        active.push(path);
        showWork();
        item.scanning = true;
        item.progress = 0;
        item.found = [];
        changed();
        try {
          const result = await engine.scan(path, {
            stepMs: settings.stepMs,
            postProcess: settings.postProcess,
            signal: source.signal,
            onProgress: (p) => {
              item.progress = p.durationMs > 0 ? p.doneMs / p.durationMs : 0;
              changed();
            },
            onSegment: (s) => {
              item.found?.push(s);
              changed();
            },
          });
          item.entry.media = result.media;
          item.entry.timeline = result.timeline;
          delete item.entry.error;
          item.verdicts = result.verdicts;
          item.changedOnDisk = false;
          item.undo = [];
          item.redo = [];
          report.scanned += 1;
          await autoLink(path, source.signal);
        } catch (e) {
          // DET-07: a cancelled scan keeps the previous timeline; other failures stay on the video (DET-10)
          if (!source.signal.aborted) {
            item.entry.error = message(e);
            report.failed += 1;
          }
        } finally {
          item.scanning = false;
          delete item.progress;
          delete item.found;
          active.splice(active.indexOf(path), 1);
          finished += 1;
          showWork();
        }
        changed({ persist: true });
      };
      let next = 0;
      const lane = async (): Promise<void> => {
        for (let path = queue[next++]; path !== undefined && !source.signal.aborted; path = queue[next++]) await scanOne(path);
      };
      const asked = settings.scanConcurrency ?? platformConcurrency;
      const lanes = Math.min(Number.isFinite(asked) ? Math.max(1, Math.floor(asked)) : 1, queue.length);
      try {
        // settle every lane before going idle: one that fails must not leave others running unseen
        const failed = (await Promise.allSettled(Array.from({ length: lanes }, lane))).find((r) => r.status === "rejected");
        if (failed) throw failed.reason;
      } finally {
        running = null;
        work = { kind: "idle" };
        lastScan = { ...report, cancelled: source.signal.aborted, tookMs: now() - startedAt };
        changed();
      }
    },

    cancel() {
      running?.cancel();
    },

    edit(path, change) {
      const item = find(path);
      const before = item?.entry.timeline;
      if (!item || !before) throw new Error(`${path} has no timeline to edit; scan it first`);
      const after = change(before, item.entry.media?.frameDurationMs ?? 40);
      if (!after) return;
      item.undo.push(before);
      item.redo = [];
      item.entry.timeline = { ...after, edited: true };
      changed({ persist: true });
    },

    undo() {
      const item = selectedItem();
      const previous = item?.undo.pop();
      if (!item || !previous || !item.entry.timeline) return;
      item.redo.push(item.entry.timeline);
      item.entry.timeline = previous;
      changed({ persist: true });
    },

    redo() {
      const item = selectedItem();
      const next = item?.redo.pop();
      if (!item || !next || !item.entry.timeline) return;
      item.undo.push(item.entry.timeline);
      item.entry.timeline = next;
      changed({ persist: true });
    },

    link(path, next) {
      const item = find(path);
      if (!item) throw new Error(`${path} is not in the library`);
      if (next === null) {
        unlink(item.entry);
      } else {
        const target = find(next);
        if (!target) throw new Error(`${next} is not in the library`);
        if (target === item) throw new Error(`${path} cannot link to itself (LNK-09)`);
        // LNK-07: a video continues from at most one other
        for (const other of items) if (other !== item && other.entry.next !== undefined && same(other.entry.next, next)) unlink(other.entry);
        unlink(item.entry); // LNK-09: a link made by hand is the user's call, never a join to check
        item.entry.next = target.entry.path;
      }
      changed({ persist: true });
    },

    keepLink(path) {
      const item = find(path);
      if (!item?.entry.next) throw new Error(`${path} has no link to keep`);
      delete item.entry.checkNext;
      changed({ persist: true });
    },

    plan: planFor,

    skipFlight(path, startMs, skip) {
      const item = find(path);
      const t = item?.entry.timeline;
      const index = t ? t.segments.findIndex((s) => s.startMs === startMs) : -1;
      if (!item || !t || index < 0) throw new Error(`${path} has no flight starting at ${startMs} ms`);
      item.entry.timeline = setSkipped(t, index, skip);
      changed({ persist: true });
    },

    async save(target, options = {}) {
      busy();
      const plan = planFor(target);
      if (!plan.ok) {
        lastSave = { written: [], failed: [], planError: plan.reason };
        changed();
        return;
      }
      const report: SaveReport = { written: [], failed: [] };
      const totals: SaveTotals = { sources: 0, sourceBytes: 0, sourceMs: 0, outputBytes: 0, keptMs: 0 };
      const counted = new Set<Item>();
      const source = cancelSource();
      running = source;
      try {
        for (const [done, file] of plan.files.entries()) {
          if (source.signal.aborted) break;
          work = { kind: "saving", current: file.path, done, total: plan.files.length };
          changed();
          try {
            const result = await engine.save(file, { overwrite: options.overwrite ?? settings.overwrite, ...encodeOptions(settings.encode) }, source.signal);
            report.written.push(result);
            totals.outputBytes += result.sizeBytes;
            totals.keptMs += result.durationMs;
            for (const part of file.parts) {
              const item = find(part.source);
              if (!item || counted.has(item)) continue;
              counted.add(item);
              totals.sources++;
              totals.sourceBytes += item.entry.sizeBytes;
              totals.sourceMs += item.entry.media?.durationMs ?? item.entry.timeline?.durationMs ?? 0;
            }
          } catch (e) {
            if (source.signal.aborted) break;
            report.failed.push({ path: file.path, reason: message(e) });
          }
        }
      } finally {
        running = null;
        work = { kind: "idle" };
        if (totals.sources > 0) report.totals = totals;
        lastSave = report;
        changed();
      }
    },

    updateSettings(change) {
      settings = { ...settings, ...change };
      if (settings.outputDir === "") {
        const { outputDir: _, ...rest } = settings;
        settings = rest; // OUT-03: back to split/ next to each video
      }
      if (settings.scanConcurrency === undefined || !(settings.scanConcurrency >= 1)) {
        const { scanConcurrency: _, ...rest } = settings;
        settings = rest; // APP-08: back to the platform default
      }
      // DET-04: re-apply post-processing to every scanned video the user has not edited
      if (change.postProcess) {
        for (const i of items) {
          const t = i.entry.timeline;
          if (t && !t.edited && t.raw) i.entry.timeline = { ...toTimeline(t.raw, t.durationMs, settings.postProcess, t.scan), raw: t.raw };
        }
      }
      changed({ persist: true });
    },
  };
}

/** A link and its LNK-06 mark go together. */
function unlink(entry: LibraryEntry): void {
  delete entry.next;
  delete entry.checkNext;
}
