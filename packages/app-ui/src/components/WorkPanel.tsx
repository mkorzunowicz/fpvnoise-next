import { formatBytes, formatSpan, type SaveTotals, type ScanReport } from "@fpvnoise/library-store";
import { fileName } from "../format.js";
import { useLibrary, useStore } from "../useLibrary.js";

const percent = (part: number, whole: number): string => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "0%");

/** OUT-13: noise cut and space saved, against the videos the saved flights came from. */
function SaveSummary({ totals: t }: { totals: SaveTotals }) {
  const removedMs = Math.max(0, t.sourceMs - t.keptMs);
  const savedBytes = t.sourceBytes - t.outputBytes;
  return (
    <dl className="summary">
      <dt>Noise removed</dt>
      <dd>{formatSpan(removedMs)} <span className="muted">({percent(removedMs, t.sourceMs)} of {formatSpan(t.sourceMs)})</span></dd>
      <dt>Flights</dt>
      <dd>{formatBytes(t.outputBytes)} <span className="muted">from {formatBytes(t.sourceBytes)} in {t.sources} video{t.sources === 1 ? "" : "s"}</span></dd>
      <dt>Space saved</dt>
      <dd>{savedBytes >= 0 ? formatBytes(savedBytes) : "none"} <span className="muted">({percent(Math.max(0, savedBytes), t.sourceBytes)})</span></dd>
    </dl>
  );
}


/** APP-09: how the last scan ended and how long it took. */
function ScanDone({ report: r }: { report: ScanReport }) {
  const videos = `${r.scanned} video${r.scanned === 1 ? "" : "s"}`;
  return (
    <div className={r.cancelled ? "done-item cancelled" : "done-item"}>
      <b>{r.cancelled ? "Scan cancelled" : "Finished scanning"}</b>: {videos} in {formatSpan(r.tookMs)}
      {r.failed > 0 ? `, ${r.failed} failed (below)` : ""}
    </div>
  );
}

/** Progress with one Cancel that always works (APP-05), errors per video (APP-06), and the last save report (OUT-13). */
export function WorkPanel() {
  const store = useStore();
  const library = useLibrary();
  const { work, lastSave, lastScan } = library;
  // DET-11: several videos can be scanning at once; each one's progress counts towards the bar
  const inFlight = library.videos.filter((v) => v.progress !== undefined);
  const partial = inFlight.reduce((sum, v) => sum + (v.progress ?? 0), 0);
  const overall = work.kind === "idle" ? 0 : (work.done + partial) / work.total;
  const others = inFlight.length - 1;
  const errors = library.videos.filter((v) => v.error !== undefined);

  return (
    <div className="work">
      {work.kind !== "idle" ? (
        <>
          <h3>{work.kind === "scanning" ? "Scanning" : "Saving"} {work.done + 1} of {work.total}</h3>
          <div className="small">{work.current ? fileName(work.current) : ""}{work.current && others > 0 ? ` and ${others} more` : ""}</div>
          <div className="prog"><i style={{ width: `${Math.round(overall * 100)}%` }} /></div>
          <button type="button" onClick={() => store.cancel()}>Cancel</button>
        </>
      ) : null}
      {lastSave && work.kind === "idle" ? (
        <div className="report">
          {lastSave.planError ? <div className="err">Nothing saved: {lastSave.planError}</div> : null}
          {lastSave.written.length > 0 ? <div className="ok">Saved {lastSave.written.length} flight{lastSave.written.length === 1 ? "" : "s"}</div> : null}
          {lastSave.totals ? <SaveSummary totals={lastSave.totals} /> : null}
          {lastSave.written.map((w) => <div className="small muted" key={w.path}>{w.path}</div>)}
          {lastSave.failed.map((f) => <div className="small err" key={f.path}>{fileName(f.path)}: {f.reason}</div>)}
        </div>
      ) : null}
      {lastScan && work.kind === "idle" ? <ScanDone report={lastScan} /> : null}
      {errors.length > 0 ? (
        <div className="errors">
          <h3>Problems</h3>
          {errors.map((v) => (
            <div className="err-item" key={v.path} title={v.error}><b>{v.name}</b>: {v.error}</div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
