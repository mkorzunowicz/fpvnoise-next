import { useLibrary, useStore } from "../useLibrary.js";

export type View = "editor" | "batch";

export function TopBar(props: { view: View; onView: (v: View) => void; settings: boolean; onSettings: (open: boolean) => void }) {
  const { view, onView } = props;
  const store = useStore();
  const library = useLibrary();
  const index = library.videos.findIndex((v) => v.path === library.selected);
  const idle = library.work.kind === "idle";
  const go = (delta: number): void => {
    const next = library.videos[index + delta];
    if (next) store.select(next.path);
  };
  const open = async (): Promise<void> => {
    const videos = await window.fpvnoise.pickFolders();
    if (!videos) return;
    await store.addVideos(videos);
    if (library.selected === null && videos[0]) store.select(store.getSnapshot().videos[0]?.path ?? null);
  };
  return (
    <header className="toolbar">
      <button type="button" onClick={() => void open()}>Open folder…</button>
      {view === "editor" && library.videos.length > 0 ? (
        <>
          <button type="button" onClick={() => go(-1)} disabled={index <= 0} aria-label="Previous video">◀</button>
          <select value={library.selected ?? ""} onChange={(e) => store.select(e.target.value || null)} className="picker">
            <option value="">Choose a video</option>
            {library.videos.map((v, i) => (
              <option key={v.path} value={v.path}>{`${v.name} · ${i + 1} of ${library.videos.length}`}</option>
            ))}
          </select>
          <button type="button" onClick={() => go(1)} disabled={index >= library.videos.length - 1} aria-label="Next video">▶</button>
        </>
      ) : null}
      <button
        type="button"
        disabled={!idle || library.toScan === 0}
        title={library.toScan === 0 ? "Every video is scanned with this detector. To scan one again, use Rescan above its timeline." : `Scan the ${library.toScan} video${library.toScan === 1 ? "" : "s"} not scanned with this detector`}
        onClick={() => void store.scan("all")}
      >
        {library.toScan > 0 ? `Scan all (${library.toScan})` : "Scan all"}
      </button>
      <span className="spacer" />
      <div className="segmented" role="group" aria-label="View">
        <button type="button" aria-pressed={view === "editor"} onClick={() => onView("editor")}>Editor</button>
        <button type="button" aria-pressed={view === "batch"} onClick={() => onView("batch")}>Batch</button>
      </div>
      <button type="button" aria-pressed={props.settings} onClick={() => props.onSettings(!props.settings)}>⚙ Settings</button>
      <span className="muted" title="detectorVersion (CLS-11)">Detector {library.detectorVersion}</span>
    </header>
  );
}
