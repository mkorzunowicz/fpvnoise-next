import { planOutput } from "@fpvnoise/core";
import type { VideoView } from "@fpvnoise/library-store";
import { clock } from "../format.js";
import { useLibrary, useStore } from "../useLibrary.js";
import { entriesOf } from "./FlightsPanel.js";
import { Thumb } from "./Thumb.js";
import { SettingsPanel } from "./SettingsPanel.js";
import { WorkPanel } from "./WorkPanel.js";

const STATE: Record<VideoView["state"], [string, string]> = {
  "not-scanned": ["not scanned", "p-no"],
  scanning: ["scanning", "p-run"],
  scanned: ["scanned", "p-ok"],
  edited: ["edited", "p-ok"],
  missing: ["missing", "p-err"],
  error: ["error", "p-err"],
};

/** Option C: the whole library as a table, for scanning and saving a full SD card. */
export function BatchView({ onEdit, settings }: { onEdit: () => void; settings: boolean }) {
  const store = useStore();
  const library = useLibrary();
  const idle = library.work.kind === "idle";
  const all = planOutput(entriesOf(library), library.settings.outputDir ? { outputDir: library.settings.outputDir } : {});
  const flightsFrom = (path: string): number => (all.ok ? all.files.filter((f) => f.parts[0]?.source === path).length : 0);

  return (
    <div className="batch">
      <div className="batch-table">
        <div className="toolbar inner">
          <button
            type="button"
            disabled={!idle || library.toScan === 0}
            title={library.toScan === 0 ? "Every video is scanned with this detector. To scan one again, use Rescan in the editor." : undefined}
            onClick={() => void store.scan("all")}
          >
            {library.toScan > 0 ? `Scan all (${library.toScan})` : "Scan all"}
          </button>
          <button type="button" className="primary" disabled={!idle || !all.ok || all.files.length === 0} onClick={() => void store.save("all")}>
            Save all flights ({all.ok ? all.files.length : 0})
          </button>
          {!all.ok ? <span className="err small">{all.reason}</span> : null}
        </div>
        <table>
          <thead>
            <tr><th /><th>Video</th><th>Length</th><th>State</th><th>Timeline</th><th>Flights</th><th>Cut</th><th /></tr>
          </thead>
          <tbody>
            {library.videos.map((v) => {
              const t = v.timeline;
              const duration = v.media?.durationMs ?? t?.durationMs ?? 0;
              const kept = t ? t.segments.reduce((s, x) => s + x.endMs - x.startMs, 0) : 0;
              const [label, pill] = STATE[v.state];
              const first = t?.segments[0];
              return (
                <tr key={v.path} className={v.path === library.selected ? "sel" : ""} onClick={() => store.select(v.path)} onDoubleClick={onEdit}>
                  <td>{v.media ? <Thumb path={v.path} atMs={first ? Math.min(first.startMs + 3_000, first.endMs) : 3_000} /> : <div className="thumb" />}</td>
                  <td><b>{v.name}</b>{v.next !== undefined ? <span className="ok small"> ↓ linked</span> : null}</td>
                  <td>{duration ? clock(duration, false) : "–"}</td>
                  <td>
                    <span className={`pill ${pill}`} title={v.error}>
                      {v.state === "scanning" ? `${label} ${Math.round((v.progress ?? 0) * 100)}%` : label}
                    </span>
                  </td>
                  <td>
                    <div className="minitl">
                      {t?.segments.map((s, i) => (
                        <i key={i} style={{ left: `${(s.startMs / duration) * 100}%`, width: `${((s.endMs - s.startMs) / duration) * 100}%` }} />
                      ))}
                    </div>
                  </td>
                  <td>{t ? flightsFrom(v.path) : ""}</td>
                  <td>{t ? clock(duration - kept, false) : ""}</td>
                  <td>
                    <button type="button" onClick={(e) => { e.stopPropagation(); store.select(v.path); onEdit(); }}>Edit</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <aside className="side">
        {settings ? <SettingsPanel /> : null}
        <WorkPanel />
      </aside>
    </div>
  );
}
