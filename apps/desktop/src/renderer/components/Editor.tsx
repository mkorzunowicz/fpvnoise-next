import { addSegment, deleteSegment, moveEnd, moveStart, splitSegment, type Timeline } from "@fpvnoise/core";
import type { VideoView } from "@fpvnoise/library-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { clock } from "../format.js";
import { useLibrary, useStore } from "../useLibrary.js";
import { FlightsPanel } from "./FlightsPanel.js";
import { EncodeSettings } from "./EncodeSettings.js";
import { LibraryPanel } from "./LibraryPanel.js";
import { SettingsPanel } from "./SettingsPanel.js";
import { WorkPanel } from "./WorkPanel.js";
import { TimelineView } from "./TimelineView.js";

const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4];

/** The segment the playhead is in, or -1. */
const segmentAt = (t: Timeline, ms: number): number => t.segments.findIndex((s) => s.startMs <= ms && ms < s.endMs);

/** What the side panel beside the player shows; the top bar's toggles choose it. */
export type SidePanel = "flights" | "settings" | "encode";

export function Editor({ side }: { side: SidePanel }) {
  const library = useLibrary();
  const video = library.videos.find((v) => v.path === library.selected) ?? null;
  return (
    <div className="editor">
      <LibraryPanel />
      <main className="stage">{video ? <Player key={video.path} video={video} /> : <div className="empty small">Choose a video in the library.</div>}</main>
      {side !== "flights" ? (
        <aside className="side">
          {side === "settings" ? <SettingsPanel example={video?.name} /> : <EncodeSettings />}
          <WorkPanel />
        </aside>
      ) : (
        <FlightsPanel video={video} />
      )}
    </div>
  );
}

type Preview =
  | { kind: "none" }
  | { kind: "making"; done: number }
  | { kind: "ready"; url: string; fail: () => void }
  | { kind: "failed"; reason: string };

/** APP-02: once the original cannot play, a preview copy is made (or found in the cache) and played instead. */
function usePreview(video: VideoView, needed: boolean): Preview {
  const [preview, setPreview] = useState<Preview>({ kind: "none" });
  useEffect(() => {
    if (!needed) return;
    const api = window.fpvnoise;
    const id = crypto.randomUUID();
    let live = true;
    setPreview({ kind: "making", done: 0 });
    const off = api.onProgress((pid, p) => {
      if (live && pid === id && p.kind === "preview") setPreview({ kind: "making", done: p.durationMs > 0 ? p.doneMs / p.durationMs : 0 });
    });
    api.preview(id, video.path).then(
      (file) => {
        if (live) setPreview({ kind: "ready", url: api.videoUrl(file), fail: () => setPreview({ kind: "failed", reason: "the copy did not play either" }) });
      },
      (e: unknown) => {
        // IPC wraps errors; keep the worker's message
        if (live) setPreview({ kind: "failed", reason: String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, "") });
      },
    );
    return () => {
      live = false;
      off();
      api.cancel(id);
    };
  }, [needed, video.path]);
  return preview;
}

function Player({ video }: { video: VideoView }) {
  const store = useStore();
  const { canUndo } = useLibrary();
  const ref = useRef<HTMLVideoElement>(null);
  const [nowMs, setNowMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [unplayable, setUnplayable] = useState(false);
  const preview = usePreview(video, unplayable);
  const frameMs = video.media?.frameDurationMs ?? 40;
  const durationMs = video.media?.durationMs ?? video.timeline?.durationMs ?? 0;

  // a seek waiting for the one before it to show its frame (scrubbing outruns the decoder)
  const pendingMs = useRef<number | null>(null);
  const resumeAfterScrub = useRef(false);

  // follow the video smoothly while it plays; while scrubbing, the playhead shows where it is going
  useEffect(() => {
    let frame = 0;
    const tick = (): void => {
      const el = ref.current;
      if (el) setNowMs(pendingMs.current ?? Math.round(el.currentTime * 1000));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  // the latest target wins: a new seek starts once the last one has shown its frame
  const seek = useCallback((ms: number) => {
    const el = ref.current;
    if (!el) return;
    const target = Math.min(durationMs, Math.max(0, ms));
    if (el.seeking) {
      pendingMs.current = target;
      return;
    }
    pendingMs.current = null;
    el.currentTime = target / 1000;
  }, [durationMs]);
  const seeked = useCallback(() => {
    const el = ref.current;
    const next = pendingMs.current;
    if (!el || next === null) return;
    pendingMs.current = null;
    el.currentTime = next / 1000;
  }, []);
  const scrub = useCallback((phase: "start" | "end") => {
    const el = ref.current;
    if (!el) return;
    if (phase === "start") {
      resumeAfterScrub.current = !el.paused;
      el.pause();
    } else if (resumeAfterScrub.current) {
      resumeAfterScrub.current = false;
      void el.play();
    }
  }, []);

  const toggle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) void el.play();
    else el.pause();
  }, []);

  const edit = useCallback(
    (change: (t: Timeline, frameMs: number) => Timeline | null) => {
      if (video.timeline) store.edit(video.path, change);
    },
    [store, video.path, video.timeline],
  );

  // shortcuts from 07-desktop-app; never while typing (APP-04)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))) return;
      const el = ref.current;
      if (!el) return;
      const t = video.timeline;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === " ") toggle();
      else if (e.key === "ArrowLeft") seek(nowMs - (e.shiftKey ? 5_000 : frameMs)); // APP-03
      else if (e.key === "ArrowRight") seek(nowMs + (e.shiftKey ? 5_000 : frameMs));
      else if (e.key === "ArrowUp") setSpeed((s) => SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(s) + 1)] ?? s);
      else if (e.key === "ArrowDown") setSpeed((s) => SPEEDS[Math.max(0, SPEEDS.indexOf(s) - 1)] ?? s);
      else if (e.key.toLowerCase() === "m") el.muted = !el.muted;
      else if (e.key.toLowerCase() === "f") void (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen());
      else if (mod && e.key.toLowerCase() === "z") (e.shiftKey ? store.redo() : store.undo());
      else if (e.key === "[" && t) {
        // start of the segment under the playhead, or of the next one
        const i = segmentAt(t, nowMs) >= 0 ? segmentAt(t, nowMs) : t.segments.findIndex((s) => s.startMs > nowMs);
        if (i >= 0) edit((tl, f) => moveStart(tl, i, nowMs, f));
      } else if (e.key === "]" && t) {
        const inside = segmentAt(t, nowMs);
        let i = inside;
        if (i < 0) for (const [k, s] of t.segments.entries()) if (s.endMs <= nowMs) i = k;
        if (i >= 0) edit((tl, f) => moveEnd(tl, i, nowMs, f));
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [edit, frameMs, nowMs, seek, store, toggle, video.timeline]);

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = speed;
  }, [speed]);

  const t = video.timeline;
  const under = t ? segmentAt(t, nowMs) : -1;
  return (
    <>
      <div className="video" onDoubleClick={() => void ref.current?.requestFullscreen()}>
        {unplayable && preview.kind !== "ready" ? (
          <div className="unplayable">
            {preview.kind === "failed" ? (
              <>{video.name} cannot play here, and no preview copy could be made: {preview.reason}. Scanning and saving still work.</>
            ) : (
              <>
                Making a preview copy to play {video.name}… {Math.round((preview.kind === "making" ? preview.done : 0) * 100)}%
                <div className="prog"><i style={{ width: `${(preview.kind === "making" ? preview.done : 0) * 100}%` }} /></div>
                <span className="small">Only for playback: scanning and saving use the original.</span>
              </>
            )}
          </div>
        ) : (
          <video
            ref={ref}
            src={preview.kind === "ready" ? preview.url : window.fpvnoise.videoUrl(video.path)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onSeeked={seeked}
            onError={() => (preview.kind === "ready" ? preview.fail() : setUnplayable(true))}
            onClick={toggle}
          />
        )}
      </div>
      <div className="transport">
        <button type="button" onClick={() => seek(nowMs - frameMs)} aria-label="One frame back">⏮</button>
        <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>{playing ? "⏸" : "▶"}</button>
        <button type="button" onClick={() => seek(nowMs + frameMs)} aria-label="One frame forward">⏭</button>
        <span className="mono">{clock(nowMs)} / {clock(durationMs)}</span>
        <span className="muted">{speed}×</span>
        <span className="spacer" />
        {t ? (
          under >= 0 ? (
            <>
              <button type="button" onClick={() => edit((tl, f) => splitSegment(tl, under, nowMs, f))}>Split at playhead</button>
              <button type="button" onClick={() => edit((tl) => deleteSegment(tl, under))}>Remove this segment</button>
            </>
          ) : (
            <button type="button" onClick={() => edit((tl, f) => addSegment(tl, nowMs, f))}>Keep from here</button>
          )
        ) : null}
        <button type="button" onClick={() => store.undo()} disabled={!canUndo}>Undo</button>
      </div>
      <TimelineView video={video} nowMs={nowMs} onSeek={seek} onScrub={scrub} />
    </>
  );
}
