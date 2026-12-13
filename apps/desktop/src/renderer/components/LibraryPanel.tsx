import { bitrateMbps, filterVideos, formatBytes, HIGH_BITRATE_MBPS, type VideoView } from "@fpvnoise/library-store";
import { useEffect, useRef, useState } from "react";
import { clock, fileName, joinCheckText } from "../format.js";
import { useLibrary, useStore } from "../useLibrary.js";
import { Thumb } from "./Thumb.js";

const STATE: Record<VideoView["state"], [string, string]> = {
  "not-scanned": ["not scanned", "p-no"],
  scanning: ["scanning", "p-run"],
  scanned: ["scanned", "p-ok"],
  edited: ["edited", "p-ok"],
  missing: ["missing", "p-err"],
  error: ["error", "p-err"],
};

const CODECS: Record<string, string> = { h264: "H.264", hevc: "HEVC", mjpeg: "MJPEG", mpeg4: "MPEG-4", vp9: "VP9", av1: "AV1" };
const codecName = (c: string): string => CODECS[c] ?? c.toUpperCase();

/** Option A: every video in a column beside the player, with what the Batch view used to show (LIB-01, LIB-07…LIB-10). */
export function LibraryPanel() {
  const store = useStore();
  const library = useLibrary();
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState(false);
  const selectedRow = useRef<HTMLDivElement | null>(null);
  const idle = library.work.kind === "idle";

  // the selection can move from elsewhere (◀ ▶, a scan): keep it in view
  // a block body: newer Chromium returns a Promise from scrollIntoView, which React would take for a cleanup
  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: "nearest" });
  }, [library.selected]);

  if (folded) {
    return (
      <aside className="library folded">
        <button type="button" onClick={() => setFolded(false)} aria-label="Show the library" title="Show the library">⟩</button>
      </aside>
    );
  }

  const plan = store.plan("all", { includeSkipped: true });
  const startingIn = (v: VideoView) => (plan.ok ? plan.files.filter((f) => f.parts[0]?.source === v.path) : []);
  const flights = (v: VideoView): number => (plan.ok ? startingIn(v).length : (v.timeline?.segments.length ?? 0));
  /** OUT-18: every part of a flight left out, joined parts in later videos included. */
  const leftOut = new Set(plan.ok ? plan.files.filter((f) => f.skipped).flatMap((f) => f.parts.map((p) => `${p.source}@${p.startMs}`)) : []);
  /** OUT-18: how many of the video's flights will be saved. */
  const chosen = (v: VideoView): number => (plan.ok ? startingIn(v).filter((f) => !f.skipped).length : flights(v));
  /** All of the video's footage belongs to a flight that starts in an earlier one (LNK-07). */
  const joined = (v: VideoView): boolean => plan.ok && plan.files.some((f) => f.parts.slice(1).some((p) => p.source === v.path));
  const shown = filterVideos(library.videos, query);

  return (
    <aside className="library">
      <div className="lib-head">
        <h3>Library · {library.videos.length} video{library.videos.length === 1 ? "" : "s"}</h3>
        <button type="button" className="bare" onClick={() => setFolded(true)} aria-label="Hide the library" title="Hide the library">⟨</button>
      </div>
      <input
        type="search"
        className="filter"
        placeholder="Filter by name"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setQuery("")}
        aria-label="Filter videos by name"
      />
      <div className="rows" role="listbox" aria-label="Videos">
        {shown.length === 0 ? (
          <div className="muted small none">No video matches “{query.trim()}”. {library.videos.length} hidden.</div>
        ) : null}
        {shown.map((v) => {
          const t = v.timeline;
          const durationMs = v.media?.durationMs ?? t?.durationMs ?? 0;
          const keptMs = t ? t.segments.reduce((s, x) => s + x.endMs - x.startMs, 0) : 0;
          const rate = bitrateMbps(v.sizeBytes, durationMs);
          const first = t?.segments[0];
          const [label, pill] = STATE[v.state];
          const n = t ? flights(v) : 0;
          const selected = v.path === library.selected;
          return (
            <div key={v.path}>
              <div
                ref={selected ? selectedRow : undefined}
                className={`lib-row${selected ? " sel" : ""}`}
                role="option"
                aria-selected={selected}
                onClick={() => store.select(v.path)}
              >
                {v.media ? <Thumb path={v.path} atMs={first ? Math.min(first.startMs + 3_000, first.endMs) : 3_000} /> : <div className="thumb" />}
                <div className="lib-info">
                  <div className="lib-name">
                    <span className="nm" title={v.path}>{v.name}</span>
                    {(v.state === "scanned" || v.state === "edited") && n === 0 && joined(v) ? (
                      <span className={`pill ${pill}`} title="Its footage is saved as part of a flight that starts in an earlier video">joined{v.state === "edited" ? " · edited" : ""}</span>
                    ) : v.state === "scanned" || v.state === "edited" ? (
                      <span className={`pill ${pill}`} title={chosen(v) < n ? `${n - chosen(v)} left out of saving` : undefined}>
                        {chosen(v) < n ? `${chosen(v)} of ${n}` : n} flight{n === 1 ? "" : "s"}
                        {v.state === "edited" ? " · edited" : ""}
                      </span>
                    ) : (
                      <span className={`pill ${pill}`} title={v.error}>
                        {v.state === "scanning" ? `${label} ${Math.round((v.progress ?? 0) * 100)}%` : label}
                      </span>
                    )}
                  </div>
                  {/* the scan at a glance: kept segments over the noise */}
                  <div className={`minitl${t ? "" : " empty"}`} aria-hidden="true">
                    {t && durationMs > 0
                      ? t.segments.map((s, i) => (
                          <i key={i} className={leftOut.has(`${v.path}@${s.startMs}`) ? "skipped" : undefined} style={{ left: `${(s.startMs / durationMs) * 100}%`, width: `${((s.endMs - s.startMs) / durationMs) * 100}%` }} />
                        ))
                      : null}
                  </div>
                  {v.error !== undefined ? (
                    <div className="meta err" title={v.error}>{v.error}</div>
                  ) : v.media ? (
                    <div className="meta">
                      {codecName(v.media.codec)} · {v.media.width}×{v.media.height} · {Math.round(v.media.fps)} fps · {durationMs ? clock(durationMs, false) : "–"}
                    </div>
                  ) : null}
                  <div className="meta">
                    {formatBytes(v.sizeBytes)}
                    {v.media && rate !== undefined ? (
                        <>
                          {" · "}
                          <span className={rate > HIGH_BITRATE_MBPS ? "hot" : ""} title={rate > HIGH_BITRATE_MBPS ? "High bitrate: the recorder compressed this file very little" : "Average bitrate"}>
                            {rate.toFixed(1)} Mbit/s
                          </span>
                        </>
                    ) : null}
                    {t ? ` · cuts ${clock(durationMs - keptMs, false)}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="bare remove"
                  disabled={!idle}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (selected) {
                      const at = library.videos.indexOf(v);
                      store.select((library.videos[at + 1] ?? library.videos[at - 1])?.path ?? null);
                    }
                    store.remove([v.path]);
                  }}
                  aria-label={`Remove ${v.name} from the library`}
                  title="Remove from the library (the file stays on disk)"
                >
                  ✕
                </button>
              </div>
              {v.next !== undefined ? <div className={`joint${v.checkNext ? " check" : ""}`} title={v.checkNext ? `Check this join: ${joinCheckText(v.checkNext)}` : undefined}>↳ continues in {fileName(v.next)}{v.checkNext ? " · check" : ""}</div> : null}
            </div>
          );
        })}
      </div>
      <div className="drop-hint">Drop videos or folders on the window to add them</div>
    </aside>
  );
}
