import { useLibrary, useStore } from "../useLibrary.js";

const fileName = (p: string): string => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);

/** Progress with one Cancel that always works (APP-05), errors per video (APP-06), and the last save report (OUT-13). */
export function WorkPanel() {
  const store = useStore();
  const library = useLibrary();
  const { work, lastSave } = library;
  const current = work.kind === "idle" ? undefined : library.videos.find((v) => v.path === work.current);
  const overall = work.kind === "idle" ? 0 : (work.done + (current?.progress ?? 0)) / work.total;
  const errors = library.videos.filter((v) => v.error !== undefined);

  return (
    <div className="work">
      {work.kind !== "idle" ? (
        <>
          <h3>{work.kind === "scanning" ? "Scanning" : "Saving"} {work.done + 1} of {work.total}</h3>
          <div className="small">{work.current ? fileName(work.current) : ""}</div>
          <div className="prog"><i style={{ width: `${Math.round(overall * 100)}%` }} /></div>
          <button type="button" onClick={() => store.cancel()}>Cancel</button>
        </>
      ) : null}
      {lastSave && work.kind === "idle" ? (
        <div className="report">
          {lastSave.planError ? <div className="err">Nothing saved: {lastSave.planError}</div> : null}
          {lastSave.written.length > 0 ? <div className="ok">Saved {lastSave.written.length} flight{lastSave.written.length === 1 ? "" : "s"}</div> : null}
          {lastSave.written.map((w) => <div className="small muted" key={w.path}>{w.path}</div>)}
          {lastSave.failed.map((f) => <div className="small err" key={f.path}>{fileName(f.path)}: {f.reason}</div>)}
        </div>
      ) : null}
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
