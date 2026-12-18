/**
 * Settings in the side panel (APP-07, APP-08), beside the timeline so detection can be tuned against
 * a real flight: post-processing changes re-apply to scanned videos at once (DET-04).
 */
import { checkNamePattern, type PostProcessSettings } from "@fpvnoise/core";
import { useEffect, useState } from "react";
import { useApi, useLibrary, useStore } from "../useLibrary.js";

/** Seconds in a text box; commits on Enter or leaving the box, refuses values out of range. */
function SecondsField(props: { label: string; hint?: string; ms: number; minMs: number; maxMs: number; onChange: (ms: number) => void }) {
  const shown = (props.ms / 1000).toFixed(1);
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(shown);
  }, [shown]);

  const commit = (): void => {
    const seconds = Number(text.replace(",", "."));
    const ms = Math.round(seconds * 1000);
    if (text.trim() === "" || !Number.isFinite(seconds) || ms < props.minMs || ms > props.maxMs) {
      setError(`${(props.minMs / 1000).toString()} to ${(props.maxMs / 1000).toString()} s`);
      return;
    }
    setError(null);
    if (ms !== props.ms) props.onChange(ms);
    setText((ms / 1000).toFixed(1));
  };

  return (
    <label className="field">
      <span className="lab">
        {props.label}
        {props.hint ? <small>{props.hint}</small> : null}
        {error ? <small className="err">{error}</small> : null}
      </span>
      <input
        className="num"
        inputMode="decimal"
        value={text}
        aria-invalid={error !== null}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setText(shown);
            setError(null);
          }
        }}
      />
      <span className="unit">s</span>
    </label>
  );
}

const TEN_MINUTES = 600_000;

export function SettingsPanel({ example }: { example?: string | undefined }) {
  const store = useStore();
  const api = useApi();
  const { settings, scanConcurrency } = useLibrary();
  const pp = settings.postProcess;
  const setPost = (change: Partial<PostProcessSettings>): void => store.updateSettings({ postProcess: { ...pp, ...change } });

  const [pattern, setPattern] = useState(settings.namePattern);
  useEffect(() => {
    setPattern(settings.namePattern);
  }, [settings.namePattern]);
  const patternError = checkNamePattern(pattern);
  const sample = example ?? "ORQA0009.MP4";
  const dot = sample.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [sample.slice(0, dot), sample.slice(dot)] : [sample, ""];
  const named = (n: number): string => `${pattern.replaceAll("{name}", stem).replaceAll("{n}", String(n))}${ext}`;

  const chooseFolder = async (): Promise<void> => {
    const dir = await api.pickOutputFolder();
    if (dir) store.updateSettings({ outputDir: dir });
  };
  const defaultFolder = (): void => store.updateSettings({ outputDir: "" });

  return (
    <div className="settings">
      <div className="group">
        <h3>Detection</h3>
        <SecondsField
          label="Scan step"
          hint="Between frames checked; boundaries are refined to the frame either way. Applies to the next scan."
          ms={settings.stepMs} minMs={40} maxMs={TEN_MINUTES}
          onChange={(stepMs) => store.updateSettings({ stepMs })}
        />
        <SecondsField
          label="Bridge short noise" hint="Static shorter than this inside a flight is kept."
          ms={pp.bridgeGapMs} minMs={0} maxMs={TEN_MINUTES} onChange={(bridgeGapMs) => setPost({ bridgeGapMs })}
        />
        <SecondsField label="Drop flights shorter than" ms={pp.minSegmentMs} minMs={0} maxMs={TEN_MINUTES} onChange={(minSegmentMs) => setPost({ minSegmentMs })} />
        <SecondsField label="Keep before each flight" ms={pp.padBeforeMs} minMs={0} maxMs={TEN_MINUTES} onChange={(padBeforeMs) => setPost({ padBeforeMs })} />
        <SecondsField label="Keep after each flight" ms={pp.padAfterMs} minMs={0} maxMs={TEN_MINUTES} onChange={(padAfterMs) => setPost({ padAfterMs })} />
        <p className="hint">These re-apply to scanned videos at once; videos you edited keep their edits.</p>
        <label className="field">
          <span className="lab">
            Videos scanned at once
            <small>More is faster on a machine with many cores; one leaves the computer free for other work.</small>
          </span>
          <select
            value={settings.scanConcurrency ?? ""}
            onChange={(e) => store.updateSettings({ scanConcurrency: Number(e.target.value) })}
          >
            <option value="">Auto ({scanConcurrency.platformDefault})</option>
            {[...new Set([1, 2, 3, 4, 6, 8, settings.scanConcurrency ?? 1])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="group">
        <h3>Linking</h3>
        <label className="field check">
          <input type="checkbox" checked={settings.autoLink} onChange={(e) => store.updateSettings({ autoLink: e.target.checked })} />
          <span className="lab">
            Join flights split across files automatically
            <small>After each scan, when the names follow on and the frames at the seam match.</small>
          </span>
        </label>
      </div>

      <div className="group">
        <h3>Output</h3>
        <div className="field">
          <span className="lab">Folder<small className="path">{settings.outputDir ?? "split/ next to each video"}</small></span>
          <button type="button" onClick={() => void chooseFolder()}>Choose…</button>
          {settings.outputDir ? <button type="button" onClick={defaultFolder}>Default</button> : null}
        </div>
        <label className="field">
          <span className="lab">File name</span>
          <input
            className="wide mono"
            value={pattern}
            spellCheck={false}
            aria-invalid={patternError !== null}
            onChange={(e) => setPattern(e.target.value)}
            onBlur={() => {
              if (patternError === null && pattern !== settings.namePattern) store.updateSettings({ namePattern: pattern });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && patternError === null) store.updateSettings({ namePattern: pattern });
              if (e.key === "Escape") setPattern(settings.namePattern);
            }}
          />
        </label>
        {patternError ? <p className="hint err">{patternError}</p> : <p className="hint">{sample} → {named(1)}, {named(2)}</p>}
        <div className="field">
          <span className="lab">When the file exists</span>
          <div className="segmented" role="group" aria-label="When the file exists">
            <button type="button" aria-pressed={!settings.overwrite} onClick={() => store.updateSettings({ overwrite: false })}>Skip</button>
            <button type="button" aria-pressed={settings.overwrite} onClick={() => store.updateSettings({ overwrite: true })}>Overwrite</button>
          </div>
        </div>
      </div>
    </div>
  );
}
