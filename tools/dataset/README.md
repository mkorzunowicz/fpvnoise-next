# tools/dataset

Builds the noise-detector dataset from analog DVR footage (spec: [09-dataset](../../docs/specs/09-dataset.md)).
The labels start as the stage 1 heuristic's guesses (`heuristicVerdict` in `@fpvnoise/core`) and
become training data once a person has reviewed them.

```sh
export FPVNOISE_FFMPEG_DIR=/path/to/lgpl/ffmpeg/bin   # see the root README
npm run dataset -- extract --archive /path/to/footage --out /path/to/datasets/v0 [--per-device 10] [--concurrency 3]
# open <out>/review.html: tap frames to fix labels, "Approve" videos whose frames are right, then "Export"
npm run dataset -- apply-review --out /path/to/datasets/v0 --corrections ~/Downloads/corrections.json
npm run dataset -- review --out /path/to/datasets/v0   # rebuild review.html and samples.jsonl
npm run dataset -- set-split --out /path/to/datasets/v0 --split test <videoId>...   # move whole videos between splits
npm run dataset -- features --out /path/to/datasets/v1   # recompute every sample's features after the core's change
# hard examples: frames of one recording with a label you chose by eye, in that video's split
npm run dataset -- add-frames --archive /path/to/footage --out /path/to/datasets/v1 \
  --video "beta75x/20200930 - igow2 week 9 scavenger hunt/ORQA0534.MP4" --split train --label noise --at 113000,114000
```

Change a dataset whose scores are already reported by copying it first (`v0` to `v1`): the models
trained on `v0` can then still be rebuilt and compared. `features` reads the saved PNGs, which are
lossless, so it gives exactly what the core computes on the same frames.

On Windows, npm mangles a path with spaces or brackets (`corrections (2).json`): rename the file, or
run `node tools/dataset/dist/main.js ...` directly after `npm run build`.

Splits are kept once chosen: `extract` reads them back from `videos.json`, so adding videos later
never moves one between splits (DS-04). Move a video before any scores are reported on the test
set, never after: a move invalidates every earlier number.

## What `extract` does

1. Finds DVR recordings by file name (`ORQA####.MP4`, `PICT####.mp4|AVI`, `YY-MM-DD HH_MM_SS.mp4`),
   skipping phone clips, HD action cameras and edited exports. Each recorder and resolution is a
   **device** (`orqa-960p`, `pict-mp4-480p`, …); up to `--per-device` videos are taken from each, in
   a stable shuffled order.
2. Splits **by video** (DS-04): one test and one validation video per device, the rest train.
3. Decodes each video once and judges a frame pair every 0.5 s at 480 px height.
4. Keeps samples: up to 3 frames per noise or blank run (15 per video), 10 clean frames at least 2 s
   from a label change, and the 5 clean frames the heuristic was least sure of ("unsure", for review).
5. Writes each sample's frame and the one after it as PNG, plus a thumbnail.

Videos already done (their `labels/<id>.json` exists) are skipped, so an interrupted run resumes.
Source videos are only read.

## Output

```text
videos.json              the chosen videos: id, path, device, split, media info
labels/<id>.json         DS-02 label file: time ranges, pre-labelled, not yet reviewed
prelabels/<id>.jsonl     every judged pair: time, stage 1 features, label, pNoise
samples/<id>.jsonl       the samples of one video (the source of truth for review edits)
devices.json             what hardware each device key (e.g. `orqa-960p`) stands for
samples.jsonl            all samples: label, prelabel, reason, features, split, boundaryMs, frame paths
frames/<id>/<ms>_1.png   the sample frame, 480 px high; _2.png is the next frame; _thumb.jpg for review
review.html              the review page
```

A sample counts as reviewed (`reviewed: true`) once it was edited or approved. The page opens on
"to review", which hides both.

`boundaryMs` is the distance to the nearest pre-label boundary: training drops unreviewed frames
within 5 s of one (DS-06).
