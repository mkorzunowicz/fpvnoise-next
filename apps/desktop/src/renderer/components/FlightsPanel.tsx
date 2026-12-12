import { planOutput, type LibraryEntry, type OutputFile } from "@fpvnoise/core";
import type { LibrarySnapshot, VideoView } from "@fpvnoise/library-store";
import { clock } from "../format.js";
import { useLibrary, useStore } from "../useLibrary.js";
import { WorkPanel } from "./WorkPanel.js";

const fileName = (p: string): string => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);

/** The library as output planning sees it. */
export function entriesOf(library: LibrarySnapshot): LibraryEntry[] {
  return library.videos.map((v) => ({
    path: v.path,
    sizeBytes: v.sizeBytes,
    modifiedAt: "",
    ...(v.media ? { media: v.media } : {}),
    ...(v.timeline ? { timeline: v.timeline } : {}),
    ...(v.next !== undefined ? { next: v.next } : {}),
  }));
}

const lengthOf = (f: OutputFile): number => f.parts.reduce((sum, p) => sum + p.endMs - p.startMs, 0);

/** Option B's right-hand panel: the flights of this video, its link, saving, and the work in progress. */
export function FlightsPanel({ video }: { video: VideoView | null }) {
  const store = useStore();
  const library = useLibrary();
  const idle = library.work.kind === "idle";
  const index = video ? library.videos.findIndex((v) => v.path === video.path) : -1;
  const successor = library.videos[index + 1];
  const plan = video?.timeline
    ? planOutput(entriesOf(library), { only: [video.path], ...(library.settings.outputDir ? { outputDir: library.settings.outputDir } : {}) })
    : null;

  return (
    <aside className="side">
      {video ? (
        <>
          <h3>Flights in {video.name}</h3>
          {!video.timeline ? (
            <p className="muted">{video.state === "error" ? video.error : "Scan the video to find its flights."}</p>
          ) : plan && !plan.ok ? (
            <p className="err">{plan.reason}</p>
          ) : plan && plan.files.length === 0 ? (
            <p className="muted">No flight found: the whole video is noise.</p>
          ) : (
            plan?.files.map((f, i) => (
              <div className="flight" key={f.path}>
                <div className="row"><b>Flight {i + 1}</b><span className="ok">{clock(lengthOf(f), false)}</span></div>
                {f.parts.map((p) => (
                  <div className="row muted mono" key={`${p.source}@${p.startMs}`}>
                    <span>{p.source === video.path ? "" : `${fileName(p.source)} `}{clock(p.startMs)}</span>
                    <span>{clock(p.endMs)}</span>
                  </div>
                ))}
                <div className="small muted">→ {fileName(f.path)}</div>
              </div>
            ))
          )}
          {video.rescanOffered ? (
            <button type="button" disabled={!idle} onClick={() => void store.scan([video.path])}>
              Scan again (detector or file changed)
            </button>
          ) : null}
          <div className="row">
            {video.next !== undefined ? (
              <>
                <span className="ok small">Continues in {fileName(video.next)}</span>
                <button type="button" onClick={() => store.link(video.path, null)}>Unlink</button>
              </>
            ) : successor ? (
              <>
                <span className="muted small">Flight continues in the next file?</span>
                <button type="button" className="link" onClick={() => store.link(video.path, successor.path)}>Link {successor.name}</button>
              </>
            ) : null}
          </div>
          <button
            type="button"
            className="primary"
            disabled={!idle || !plan || !plan.ok || plan.files.length === 0}
            onClick={() => void store.save([video.path])}
          >
            Save {plan && plan.ok ? plan.files.length : 0} flight{plan && plan.ok && plan.files.length === 1 ? "" : "s"}
          </button>
        </>
      ) : (
        <p className="muted">Choose a video to see its flights.</p>
      )}
      <WorkPanel />
    </aside>
  );
}
