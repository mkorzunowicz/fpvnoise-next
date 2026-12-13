import { moveEnd, moveStart, type JoinCheck, type Timeline } from "@fpvnoise/core";
import { hitTest, msToPx, pxToMs, type VideoView } from "@fpvnoise/library-store";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { clock, fileName, joinCheckText } from "../format.js";
import { useLibrary, useStore } from "../useLibrary.js";
import { VideoStepper } from "./VideoStepper.js";

type Drag = { kind: "start" | "end"; index: number; ms: number };

/** Kept segments over the cut track, the detector's confidence above, and the playhead (04-timeline). */
export function TimelineView(props: {
  video: VideoView;
  nowMs: number;
  onSeek: (ms: number) => void;
  /** Pressing and dragging on the track scrubs: "start" on press, "end" on release. */
  onScrub: (phase: "start" | "end") => void;
}) {
  const { video, nowMs, onSeek, onScrub } = props;
  const store = useStore();
  // OUT-18: the segments of flights left out of saving, by index; a joined flight dims its part here too
  const skippedPlan = video.timeline ? store.plan([video.path], { includeSkipped: true }) : null;
  const leftOut = new Set(
    skippedPlan && skippedPlan.ok
      ? skippedPlan.files
          .filter((f) => f.skipped)
          .flatMap((f) => f.parts.filter((part) => part.source === video.path))
          .map((part) => video.timeline?.segments.findIndex((seg) => seg.startMs === part.startMs) ?? -1)
      : [],
  );
  const library = useLibrary();
  const idle = library.work.kind === "idle";
  // TL-07: the videos this one's flights come from and go on into
  const from = library.videos.find((v) => v.next === video.path);
  const into = video.next;
  // a join to check is marked on both ends: the tab out of A and the tab into B
  const tabs = (
    <>
      {from ? <LinkTab path={from.path} side="in" check={from.checkNext} /> : null}
      {into ? <LinkTab path={into} side="out" check={video.checkNext} /> : null}
    </>
  );
  const track = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLCanvasElement>(null);
  const [widthPx, setWidthPx] = useState(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const durationMs = video.timeline?.durationMs ?? video.media?.durationMs ?? 0;
  const frameMs = video.media?.frameDurationMs ?? 40;
  const scale = { durationMs, widthPx };

  // the track element changes when a scan finishes, so measure whichever one is mounted
  const [trackEl, setTrackEl] = useState<HTMLDivElement | null>(null);
  const trackRef = (el: HTMLDivElement | null): void => {
    track.current = el;
    setTrackEl(el);
  };
  useEffect(() => {
    if (!trackEl) return;
    const observer = new ResizeObserver(() => setWidthPx(trackEl.clientWidth));
    observer.observe(trackEl);
    setWidthPx(trackEl.clientWidth);
    return () => observer.disconnect();
  }, [trackEl]);

  // TL-08: one tick per classified frame, coloured by label
  useEffect(() => {
    const canvas = strip.current;
    if (!canvas || widthPx === 0) return;
    canvas.width = widthPx * devicePixelRatio;
    canvas.height = 10 * devicePixelRatio;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.scale(devicePixelRatio, devicePixelRatio);
    const css = getComputedStyle(canvas);
    const colour = { clean: css.getPropertyValue("--kept"), breakup: css.getPropertyValue("--warn"), noise: css.getPropertyValue("--cut"), blank: css.getPropertyValue("--cut") };
    const verdicts = video.verdicts ?? [];
    verdicts.forEach((v, i) => {
      const x = msToPx(v.timeMs, scale);
      const next = verdicts[i + 1];
      const w = Math.max(1, next ? msToPx(next.timeMs, scale) - x : 1);
      g.fillStyle = colour[v.label];
      g.globalAlpha = v.label === "clean" ? 0.35 : 0.9;
      g.fillRect(x, 0, w, 10);
    });
  }, [video.verdicts, widthPx, durationMs]);

  // scrubbing: press anywhere but a segment edge and drag; the player seeks as the pointer moves
  const scrubbing = useRef(false);
  const pointerMs = (e: PointerEvent<HTMLDivElement>): number =>
    pxToMs(e.clientX - e.currentTarget.getBoundingClientRect().left, scale, frameMs);
  const scrubStart = (e: PointerEvent<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubbing.current = true;
    onScrub("start");
    onSeek(pointerMs(e));
  };
  const scrubMove = (e: PointerEvent<HTMLDivElement>): boolean => {
    if (!scrubbing.current) return false;
    onSeek(pointerMs(e));
    return true;
  };
  const scrubEnd = (): boolean => {
    if (!scrubbing.current) return false;
    scrubbing.current = false;
    onScrub("end");
    return true;
  };

  // DET-08: while a scan runs, the ranges found so far stand in for the timeline it will replace
  if (!video.timeline || video.found) {
    return (
      <div className="tl">
        <div className="tlhead">
          <span>{video.state === "scanning" ? `Scanning… ${Math.round((video.progress ?? 0) * 100)}%` : "Not scanned yet"}</span>
          <span className="row"><VideoStepper labelled /></span>
          {video.state !== "scanning" ? <button type="button" onClick={() => void store.scan([video.path])}>Scan this video</button> : null}
        </div>
        <div className={`lane${from || into ? " linked" : ""}`}>
          <div className="track empty-track" ref={trackRef} onPointerDown={scrubStart} onPointerMove={scrubMove} onPointerUp={scrubEnd} onPointerCancel={scrubEnd}>
            {(video.found ?? []).map((s) => (
              <div key={s.startMs} className="seg found" style={{ left: msToPx(s.startMs, scale), width: Math.max(2, msToPx(s.endMs - s.startMs, scale)) }} />
            ))}
            <div className="ph" style={{ left: msToPx(nowMs, scale) }} />
          </div>
          {tabs}
        </div>
      </div>
    );
  }

  // while dragging, show the edge where the pointer is; the store gets one edit on release
  const shown: Timeline = drag
    ? (drag.kind === "start" ? moveStart : moveEnd)(video.timeline, drag.index, drag.ms, frameMs)
    : video.timeline;
  const kept = shown.segments.reduce((sum, s) => sum + s.endMs - s.startMs, 0);
  const x = (e: PointerEvent<HTMLDivElement>): number => e.clientX - (track.current?.getBoundingClientRect().left ?? 0);

  const down = (e: PointerEvent<HTMLDivElement>): void => {
    const hit = hitTest(shown, x(e), scale);
    if (hit.kind === "start" || hit.kind === "end") {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: hit.kind, index: hit.index, ms: pxToMs(x(e), scale, frameMs) });
    } else {
      scrubStart(e);
    }
  };
  const move = (e: PointerEvent<HTMLDivElement>): void => {
    if (scrubMove(e)) return;
    if (drag) setDrag({ ...drag, ms: pxToMs(x(e), scale, frameMs) });
    else if (track.current) {
      const hit = hitTest(shown, x(e), scale);
      track.current.style.cursor = hit.kind === "start" || hit.kind === "end" ? "ew-resize" : "pointer";
    }
  };
  const up = (): void => {
    if (scrubEnd() || !drag) return;
    const { kind, index, ms } = drag;
    setDrag(null);
    store.edit(video.path, (t, f) => (kind === "start" ? moveStart : moveEnd)(t, index, ms, f));
  };

  return (
    <div className="tl">
      <div className="tlhead">
        <span>
          Kept {clock(kept, false)} of {clock(durationMs, false)} · {shown.segments.length} segment{shown.segments.length === 1 ? "" : "s"}
          {shown.edited ? " · edited" : ""}
        </span>
        <span className="muted">drag edges · [ ] set start / end · Ctrl+Z undo</span>
        <span className="row"><VideoStepper labelled /></span>
        <button
          type="button"
          disabled={!idle}
          title="Scan this video again; also joins it to a split neighbour when auto-linking is on"
          onClick={() => {
            // LIB-14: an edited timeline is never re-scanned without asking
            if (video.timeline?.edited && !window.confirm(`Rescan ${video.name}? Your edits to its timeline will be replaced.`)) return;
            void store.scan([video.path]);
          }}
        >
          {video.state === "scanning" ? `Scanning… ${Math.round((video.progress ?? 0) * 100)}%` : "Rescan"}
        </button>
      </div>
      <div className={`lane${from || into ? " linked" : ""}`}>
        <canvas className="conf" ref={strip} style={{ width: "100%", height: 10 }} />
        <div className="track" ref={trackRef} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => {
          scrubEnd();
          setDrag(null);
        }}>
          {shown.segments.map((s, i) => (
            <div key={i} className={`seg${leftOut.has(i) ? " skipped" : ""}`} title={leftOut.has(i) ? "Left out of saving" : undefined} style={{ left: msToPx(s.startMs, scale), width: Math.max(2, msToPx(s.endMs - s.startMs, scale)) }}>
              {msToPx(s.endMs - s.startMs, scale) > 90 ? clock(s.endMs - s.startMs, false) : ""}
            </div>
          ))}
          <div className="ph" style={{ left: msToPx(nowMs, scale) }} />
          {drag ? <div className="dragtip mono" style={{ left: msToPx(drag.ms, scale) }}>{clock(drag.ms)}</div> : null}
        </div>
        {tabs}
        <div className="ticks">
          {[0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => (
            <span key={f}>{clock(durationMs * f, false)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** TL-07: a tab beside the track naming the video the flight comes from or goes on into; it opens that video. */
function LinkTab(props: { path: string; side: "in" | "out"; check?: JoinCheck | undefined }) {
  const store = useStore();
  const name = fileName(props.path);
  const check = props.check ? `: check this join (${joinCheckText(props.check)})` : "";
  const title = props.side === "in" ? `Continues from ${name}${check}` : `Continues in ${name}${check}`;
  return (
    <button
      type="button"
      className={`linktab ${props.side}${props.check ? " check" : ""}`}
      title={title}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => store.select(props.path)}
    >
      {props.side === "in" ? `${props.check ? "? " : ""}← ${name}` : `${name} →${props.check ? " ?" : ""}`}
    </button>
  );
}
