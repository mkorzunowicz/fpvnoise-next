import { useAddVideos, useLibrary, useStore } from "../useLibrary.js";
import type { SidePanel } from "./Editor.js";
import { encodeSummary } from "./EncodeSettings.js";
import { ScanAllButton } from "./ScanAllButton.js";

export function TopBar(props: { side: SidePanel; onSide: (side: SidePanel) => void }) {
  const store = useStore();
  const library = useLibrary();
  const add = useAddVideos();
  const index = library.videos.findIndex((v) => v.path === library.selected);
  const idle = library.work.kind === "idle";
  const go = (delta: number): void => {
    const next = library.videos[index + delta];
    if (next) store.select(next.path);
  };
  const open = async (): Promise<void> => {
    const videos = await window.fpvnoise.pickFolders();
    if (videos) await add(videos);
  };
  const all = store.plan("all");
  const count = all.ok ? all.files.length : 0;
  return (
    <header className="toolbar">
      <button type="button" onClick={() => void open()}>Open folder…</button>
      {library.videos.length > 0 ? (
        <>
          <button type="button" onClick={() => go(-1)} disabled={index <= 0} aria-label="Previous video">◀</button>
          <button type="button" onClick={() => go(1)} disabled={index >= library.videos.length - 1} aria-label="Next video">▶</button>
          <ScanAllButton />
          <button
            type="button"
            className="primary"
            disabled={!idle || count === 0}
            title={all.ok ? "Every flight in the library, each to its own file" : all.reason}
            onClick={() => void store.save("all")}
          >
            Save all flights ({count})
          </button>
          {!all.ok ? <span className="err small" title={all.reason}>Cannot save all: {all.reason}</span> : null}
        </>
      ) : null}
      <span className="spacer" />
      {/* each toggle swaps the side panel; pressing it again goes back to the flights */}
      <button type="button" aria-pressed={props.side === "encode"} onClick={() => props.onSide(props.side === "encode" ? "flights" : "encode")}>
        {encodeSummary(library.settings.encode)}
      </button>
      <button type="button" aria-pressed={props.side === "settings"} onClick={() => props.onSide(props.side === "settings" ? "flights" : "settings")}>⚙ Settings</button>
      <span className="muted" title="detectorVersion (CLS-11)">Detector {library.detectorVersion}</span>
    </header>
  );
}
