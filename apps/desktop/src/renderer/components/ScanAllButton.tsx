/**
 * Scan all, or Rescan all once every video is scanned with this detector (LIB-14). Rescan all leaves
 * out videos the user edited: those are only rescanned one at a time, after asking.
 */
import { useLibrary, useStore } from "../useLibrary.js";

const videos = (n: number): string => `${n} video${n === 1 ? "" : "s"}`;

export function ScanAllButton() {
  const store = useStore();
  const library = useLibrary();
  const idle = library.work.kind === "idle";

  if (library.toScan > 0) {
    return (
      <button type="button" disabled={!idle} title={`Scan the ${videos(library.toScan)} not scanned with this detector`} onClick={() => void store.scan("all")}>
        Scan all ({library.toScan})
      </button>
    );
  }

  const again = library.videos.filter((v) => v.state === "scanned").map((v) => v.path);
  const edited = library.videos.filter((v) => v.state === "edited").length;
  const keeps = edited > 0 ? ` ${videos(edited)} you edited keep${edited === 1 ? "s" : ""} their timeline; use Rescan above a timeline for those.` : "";
  return (
    <button
      type="button"
      disabled={!idle || again.length === 0}
      title={again.length > 0 ? `Scan the ${videos(again.length)} again.${keeps}` : `Nothing to rescan.${keeps}`}
      onClick={() => void store.scan(again)}
    >
      Rescan all ({again.length})
    </button>
  );
}
