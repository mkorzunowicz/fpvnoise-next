# 04 — Timeline

A timeline is the list of kept segments of one video. Detection produces it; the user can correct
it. Whatever the timeline says is what gets written out.

## Model

```ts
interface Segment  { startMs: number; endMs: number; origin: "detected" | "manual" }
interface Timeline { durationMs: number; segments: Segment[] }
```

- **TL-01** `done` Segments are half-open ranges `[startMs, endMs)`, sorted by `startMs`, never
  overlapping, and within `[0, durationMs]`. Every operation in the core keeps these rules and is
  unit-tested for them. (v1 stored `Start`, `Duration` and `End` separately and they could drift
  apart.)
- **TL-02** `done` `endMs - startMs` is at least one frame.
- **TL-03** `done` Editing a detected segment changes its `origin` to `manual` and marks the entry
  *edited* (LIB-14).

## Editing operations

These are core functions. The UI only maps gestures to them.

| Operation | Behaviour | v1 gesture (kept) |
|---|---|---|
| Move start / move end | Clamped to the neighbouring segment and to the video bounds | Drag a segment's left / right handle |
| Delete | Removes the segment | Drag a handle past the minimum width (handle turns red), release |
| Add | New segment at a position, default length 10 s, clamped to free space. Refused if the position is inside a segment. | Double-click empty timeline space |
| Split | Cuts a segment in two at a position | new |
| Merge with next | Joins two neighbouring segments | new |
| Snap | Moves a boundary to the nearest frame start | new, automatic while dragging |

- **TL-04** `done` All edits are undoable (undo/redo within the session).
- **TL-05** `done` While dragging a boundary, the player seeks to that time so the user sees the frame
  they are cutting at (v1 did this).
- **TL-06** `done` Editing works whether or not the video was scanned. A user can build a timeline by
  hand (v1 allowed this).

## Display

- **TL-07** `done` The timeline shows kept segments, noise as the gaps between them, the playhead, and
  a marker when the video links to the next one (and from the previous one): a tab beside each end of
  the track naming that video, which opens it. A join to check (LNK-06) has a dashed amber tab with
  "?". Previous and next buttons beside the timeline step through the library.
- **TL-08** `done` It SHOULD show the scan's verdicts as a thin strip above the segments, so the user can
  see what was judged where and where detection was unsure: clean, breakup and cut frames in their own
  colours, kept frames that nearly got cut (DET-14) outlined, a legend under the timeline, and each mark's
  time, verdict, `pNoise` and deciding stage on hover. (A `pNoise` heat strip was the first idea; the
  user chose verdict colours with outlined near-misses from a mockup.)
