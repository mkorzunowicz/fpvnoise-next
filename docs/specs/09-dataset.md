# 09 — Dataset and training

The v1 training images are gone, so the dataset is rebuilt. That is an opportunity: v1's dataset
was a folder of stills, and the new one is built from whole videos with time-range labels, which is
faster to label and prevents the train/test leakage suspected in v1.

## Labelling by time range, not by image

A label is a time range of a video with a class, for example `ORQA0722.MP4 182300–190000 noise`.
Frames are then sampled from the ranges as needed.

- **DS-01** `done` A corrected timeline from the app is a set of labels: segments are clean, gaps are
  noise. Every video a user reviews and corrects becomes training data. Breakup and blank are
  labelled as extra ranges on top.
- **DS-02** `done` Labels are stored as JSON next to the dataset, one file per video:
  `{ video, fingerprint, durationMs, device, ranges: [{ startMs, endMs, label }] }`. The
  fingerprint is the file size plus a SHA-256 of its first and last MiB: a full hash would read
  every byte of a 1 GB recording just to name it, and DVR files are never edited in place.
- **DS-03** `done` `device` records the goggles or DVR model (for example "Orqa FPV.One", "Skyzone
  SKY04X", "Eachine EV800D"). Accuracy is reported per device.

## Bootstrapping without the old images

1. **Collect** 30–60 videos across every device and resolution available. Include the hard cases:
   dark footage, night flights, heavy breakup, blank "no signal" screens, OSD on and off, footage
   that starts or ends mid-flight.
2. **Pre-label** with what already exists, to save time:
   - the v1 app (still runs on Windows) gives timelines for most videos;
   - the stage 1 feature check on its own (heuristic thresholds) gives a second opinion. This is
     what `tools/dataset` uses: the v1 app needs Windows and the old model.
3. **Review** each pre-labelled timeline in the timeline editor (phase 2 uses a minimal review page
   of the sampled frames, `tools/dataset`; later the desktop app's timeline editor) and fix it. Reviewing a timeline takes about a minute per video; labelling
   stills one by one took far longer.
4. **Extract** frames: `fpvnoise dataset extract` samples frames from labelled ranges at 480 px
   height, lossless PNG, plus the next frame for stage 1 features (CLS-01, CLS-02).

## Splits

- **DS-04** `done` Train / validation / test splits are made **by video**, never by frame. Frames from one
  video are near-duplicates and would otherwise inflate the scores.
- **DS-05** `partial: no held-out device yet (#1)` The test set includes at least one video from each device. Where possible, one device is
  held out entirely, to measure how the model does on goggles it has never seen. That is v1's
  failure mode.
- **DS-06** `done` Frames taken from a time-range label within 5 s of its boundary are excluded from
  training, because the label is uncertain there. They are kept in the test set to measure
  boundary accuracy. A frame whose label a person checked on its own (reviewed on the review page)
  is not uncertain and stays in training: most noise runs are shorter than 10 s, so the margin
  would otherwise drop nearly all noise and every blank frame (v0: 255 of 291 noise frames).

## Training (tools/training, Python)

- **DS-07** `done` Stage 1: compute features (with the same definitions as the TypeScript core, checked by
  the golden fixtures in CLS-12), fit logistic regression, choose thresholds, export JSON.
- **DS-08** `done` Stage 2: fine-tune a small pretrained CNN with the augmentations in CLS-09 and export
  ONNX. Use pretrained weights whose license allows redistribution in an MIT project (for example
  Apache-2.0 or BSD weights), and record the source in the model card.
- **DS-09** `todo (#5)` Each detector bundle ships with a model card: data summary per device, per-class and
  per-device accuracy on the test set, boundary error in milliseconds, and the training settings.
- **DS-10** `done` The video-level metric that matters most is **lost flight time** (clean footage
  wrongly cut), then **kept noise time**. Losing footage is worse than keeping some noise, so
  thresholds are tuned to favour keeping.

## Growing the dataset later

- **DS-11** `todo` The app MAY offer "send this correction to improve detection", which exports the
  video's label file and a few sampled frames for the user to attach to a GitHub issue. Nothing is
  uploaded automatically. (v1's issue template already asked users for sample videos.)
