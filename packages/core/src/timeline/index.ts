/**
 * Editing a timeline: the operations every UI maps its gestures to. Spec: docs/specs/04-timeline.md.
 * Every function returns a new timeline that still satisfies TL-01 and never mutates its input.
 */
import type { Segment, Timeline } from "../model.js";

function segmentAt(timeline: Timeline, index: number): Segment {
  const segment = timeline.segments[index];
  if (!segment) {
    throw new RangeError(`no segment ${index} in a timeline of ${timeline.segments.length}`);
  }
  return segment;
}

function replaceAt(timeline: Timeline, index: number, segment: Segment): Timeline {
  const segments = timeline.segments.slice();
  segments[index] = segment;
  return { ...timeline, segments, edited: true };
}

/** The start of the frame nearest to `ms`, in whole milliseconds. Works for fractional frame durations. */
export function snapToFrame(ms: number, frameMs: number): number {
  return Math.round(Math.round(ms / frameMs) * frameMs);
}

/** Length of a segment added by hand when there is room for it (TL table "Add"). */
export const DEFAULT_ADDED_SEGMENT_MS = 10_000;

/**
 * Adds a manual segment starting at `atMs`, up to 10 s long, clamped to the free space before the
 * next segment or the video end. Returns null when `atMs` is inside a segment or less than one
 * frame is free there.
 */
export function addSegment(timeline: Timeline, atMs: number, frameMs: number): Timeline | null {
  const startMs = snapToFrame(atMs, frameMs);
  if (timeline.segments.some((s) => s.startMs <= startMs && startMs < s.endMs)) return null;

  const next = timeline.segments.findIndex((s) => s.startMs > startMs);
  const limit = timeline.segments[next]?.startMs ?? timeline.durationMs;
  const endMs = Math.min(startMs + DEFAULT_ADDED_SEGMENT_MS, limit);
  if (endMs - startMs < frameMs) return null;

  const segments = timeline.segments.slice();
  segments.splice(next === -1 ? segments.length : next, 0, { startMs, endMs, origin: "manual" });
  return { ...timeline, segments, edited: true };
}

/** Moves a segment's start, clamped to at least one frame and at least the previous segment or 0. */
export function moveStart(timeline: Timeline, index: number, toMs: number, frameMs: number): Timeline {
  const segment = segmentAt(timeline, index);
  const limit = timeline.segments[index - 1]?.endMs ?? 0;
  const longest = snapToFrame(segment.endMs - frameMs, frameMs);
  const startMs = Math.max(Math.min(snapToFrame(toMs, frameMs), longest), limit);
  return replaceAt(timeline, index, { ...segment, startMs, origin: "manual" });
}

/** Moves a segment's end, clamped to at least one frame and at most the next segment or the video end. */
export function moveEnd(timeline: Timeline, index: number, toMs: number, frameMs: number): Timeline {
  const segment = segmentAt(timeline, index);
  const limit = timeline.segments[index + 1]?.startMs ?? timeline.durationMs;
  const shortest = snapToFrame(segment.startMs + frameMs, frameMs);
  const endMs = Math.min(Math.max(snapToFrame(toMs, frameMs), shortest), limit);
  return replaceAt(timeline, index, { ...segment, endMs, origin: "manual" });
}

/** OUT-18: leaves the flight starting at this segment out of saving, or takes it back. Not an edit of the timeline. */
export function setSkipped(timeline: Timeline, index: number, skip: boolean): Timeline {
  const { skip: _, ...segment } = segmentAt(timeline, index);
  const segments = timeline.segments.slice();
  segments[index] = skip ? { ...segment, skip: true } : segment;
  return { ...timeline, segments };
}

/** Removes a segment. In the UI: dragging a handle past the minimum width and releasing. */
export function deleteSegment(timeline: Timeline, index: number): Timeline {
  segmentAt(timeline, index);
  return { ...timeline, segments: timeline.segments.filter((_, i) => i !== index), edited: true };
}

/** Cuts a segment in two at the frame nearest `atMs`. Null unless both halves keep at least one frame. */
export function splitSegment(timeline: Timeline, index: number, atMs: number, frameMs: number): Timeline | null {
  const segment = segmentAt(timeline, index);
  const cutMs = snapToFrame(atMs, frameMs);
  if (cutMs - segment.startMs < frameMs || segment.endMs - cutMs < frameMs) return null;

  const segments = timeline.segments.slice();
  segments.splice(
    index,
    1,
    { startMs: segment.startMs, endMs: cutMs, origin: "manual" },
    { startMs: cutMs, endMs: segment.endMs, origin: "manual" },
  );
  return { ...timeline, segments, edited: true };
}

/** Joins a segment with the next one, including the gap between them. Null for the last segment. */
export function mergeWithNext(timeline: Timeline, index: number): Timeline | null {
  const segment = segmentAt(timeline, index);
  const next = timeline.segments[index + 1];
  if (!next) return null;

  const segments = timeline.segments.slice();
  segments.splice(index, 2, { startMs: segment.startMs, endMs: next.endMs, origin: "manual" });
  return { ...timeline, segments, edited: true };
}
