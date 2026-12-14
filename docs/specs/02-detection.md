# 02 — Detection (scanning a video)

A scan turns one video into a timeline. It asks the classifier ([03](03-classifier.md)) about
individual frames. This spec is about *which* frames to ask about and how answers become segments.

## Algorithm: coarse steps, then bisection at each change

This is v1's approach, which worked well. It needs a few hundred classifications per video instead
of one per frame.

1. Classify the frame at `t = 0`, then every `stepMs` (the *coarse pass*).
2. When two neighbouring samples disagree (one noise, one not), bisect the interval between them
   until it is shorter than one frame. The boundary is the first frame of the new state.
3. Always classify the last frame of the video, even if it does not fall on a step.
4. Kept segments are the ranges classified as clean or breakup.
5. A kept coarse sample with `pNoise` of 0.5 or more is *suspicious*: the scan also classifies every
   `stepMs / 5` between it and both its neighbours (the *closer look*), and bisects any change
   among those as in step 2.

```
samples:  C     C     C     N     N     C     C
          |-----|-----|--x--|-----|---x-|-----|
                         ^ bisect here    ^ and here
```

- **DET-01** `done` The scanner MUST implement the algorithm above in `packages/core`, using only the
  `FrameSource` and `FrameClassifier` ports. It knows nothing about players, files or platforms.
- **DET-02** `done` All positions are integer milliseconds. A boundary is placed on a frame start time
  reported by the frame source, never on a rounded value.
- **DET-03** `done` Given the same frames and classifier, a scan MUST produce the same timeline. Tests
  use a scripted fake frame source.

## Settings

| Setting | Default | v1 | Meaning |
|---|---|---|---|
| `stepMs` | 5000 | 10 s ("prediction precision") | Coarse step. Larger is faster but can miss short segments. |
| `minSegmentMs` | 3000 | none | Kept segments shorter than this are dropped (a few seconds of signal between noise is not a flight). |
| `bridgeGapMs` | 1500 | none | Noise shorter than this inside a flight is kept, so a short dropout does not split the flight. |
| `padBeforeMs` / `padAfterMs` | 0 / 0 | "added seconds", never implemented | Extend each segment, clamped to the video. Segments whose padding meets are merged into one. |

- **DET-04** `done` `bridgeGapMs` is applied before `minSegmentMs`, then padding. All three are
  post-processing on the raw boundaries, so changing them does not require a new scan.
  The raw boundaries are kept with the timeline (`timeline.raw`, LIB-12), so this also works after
  a restart. Timelines the user edited keep their edits.
- **DET-05** `partial: defaults set, not yet tuned on the dataset` Default values are a starting point. Phase 2 tunes them against the labelled
  dataset ([09](09-dataset.md)).

## Known limitation and mitigation

Anything shorter than `stepMs` that starts and ends between two samples is invisible to the
coarse pass. For noise inside a flight that is usually harmless (it would be bridged anyway).
For short flights it means loss.

- **DET-14** `done` The scanner MUST look closer around suspicious samples (step 5). A kept sample
  can sit inside noise the coarse pass stepped over: a breakup verdict just under the cut line in
  the static at a video's end kept the whole video before. A sample the classifier is sure of costs
  no extra frames.
- **DET-06** `todo` The scanner SHOULD offer a *thorough* mode that halves `stepMs` inside noise runs
  longer than `4 × stepMs`, to find short flights hidden in long noise.

## Running a scan

- **DET-07** `done` A scan MUST be cancellable at any point. A cancelled scan leaves the previous timeline
  unchanged (v1 cleared it).
- **DET-08** `done` A scan MUST report progress as `{ phase: "coarse" | "refine", doneMs, durationMs }`
  and each segment as soon as both of its ends are known, so the UI can draw segments live.
- **DET-09** `done` Batch scanning processes library entries in library order (LIB-06). It skips entries
  that are already scanned with the current `detectorVersion`, unless the user asks to redo them,
  and never re-scans *edited* entries without asking (LIB-14).
- **DET-10** `done` One failing video MUST NOT stop a batch. Its entry is marked *error* with the reason,
  and the batch continues.
- **DET-11** `done` Batch scanning MAY run several videos in parallel. The default concurrency is 1 on
  mobile and `min(4, cpuCount / 2)` on desktop and the web (there, each video in an engine worker of its own).
- **DET-12** `done` After a successful scan, link detection ([05](05-linking.md)) runs for the entry if
  auto-linking is on.

## Performance target

- **DET-13** `partial: measured on a 32-thread desktop, not a mid-range laptop` On a mid-range 2024
  laptop, scanning a 5-minute 720×480 DVR file with default
  settings SHOULD take under 10 s with the desktop adapters. This is a target, not a gate: measure
  it in phase 3 and adjust. Measured 2026-12-13 with the FFmpeg adapter and the current detector: a
  4.8-minute 640×480 H.264 file in 3.2 s, a 10-minute 720×480 H.264 file in 10.5 s, five files
  (39 minutes) in 26.8 s one at a time and 20.2 s four at a time (59.7 s before the coarse pass was
  batched).
