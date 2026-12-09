/**
 * Timeline geometry shared by every UI's timeline (ADR 0006): milliseconds to pixels and back,
 * snapped to frames, and which segment edge a pointer is on. Components only draw.
 */
import type { Timeline } from "@fpvnoise/core";

export interface TimelineScale {
  durationMs: number;
  widthPx: number;
}

export const msToPx = (ms: number, s: TimelineScale): number => (s.durationMs > 0 ? (ms / s.durationMs) * s.widthPx : 0);

/** A pointer position as a time, clamped to the video and snapped to the frame grid. */
export function pxToMs(px: number, s: TimelineScale, frameMs: number): number {
  const ms = s.widthPx > 0 ? (px / s.widthPx) * s.durationMs : 0;
  const clamped = Math.min(s.durationMs, Math.max(0, ms));
  return frameMs > 0 ? Math.min(s.durationMs, Math.round(Math.round(clamped / frameMs) * frameMs)) : Math.round(clamped);
}

export type TimelineHit = { kind: "start" | "end"; index: number } | { kind: "segment"; index: number } | { kind: "none" };

/** What is under the pointer: a segment edge (within `grabPx`), a segment body, or nothing. */
export function hitTest(timeline: Timeline, px: number, s: TimelineScale, grabPx = 6): TimelineHit {
  let best: { kind: "start" | "end"; index: number; distance: number } | null = null;
  timeline.segments.forEach((seg, index) => {
    for (const kind of ["start", "end"] as const) {
      const distance = Math.abs(msToPx(kind === "start" ? seg.startMs : seg.endMs, s) - px);
      if (distance <= grabPx && (!best || distance < best.distance)) best = { kind, index, distance };
    }
  });
  if (best) {
    const { kind, index } = best;
    return { kind, index };
  }
  const index = timeline.segments.findIndex((seg) => msToPx(seg.startMs, s) <= px && px < msToPx(seg.endMs, s));
  return index >= 0 ? { kind: "segment", index } : { kind: "none" };
}
