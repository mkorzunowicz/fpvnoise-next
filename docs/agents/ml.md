# Machine learning (detector)

Hazards in the noise detector: training in `tools/training/` (Python), and the stage 1 features,
preprocessing and stage 2 runner in `packages/core/src/classifier/`. The specs are
[03-classifier](../specs/03-classifier.md) and [09-dataset](../specs/09-dataset.md). Applies from
phase 2; until `tools/training/` exists, the dataset and eval set below are the first tasks.

## Claims need the eval set
- "Detects better" is a claim about **lost flight time** and **kept noise time** on the test set,
  per device (DS-09, DS-10). Before changing preprocessing, features, thresholds, augmentation or
  the model, report those numbers before and after. One change per comparison.
- The test set is split **by video**, never by frame (DS-04). Moving a video between splits, or
  sampling frames from a test video into training, invalidates every earlier number. v1's 99.7%
  was most likely this leak.
- Losing footage is worse than keeping noise: a change that lowers kept noise but raises lost
  flight time is a regression unless the user agrees otherwise.

## What the footage taught (2026-12-09 calibration)
- Synthetic white noise is a poor stand-in for real static: after the DVR's H.264, static scores a
  Laplacian ratio of about 1-2 (not 20), and footage 0.02-0.1, up to 0.55 on flat frames. Tune and
  test against real frames, not generated ones.
- There are several kinds of signal loss: bright static, dark static (nearly black, faint bands),
  flat grey screens, and breakup (colour bands with the scene visible). Low brightness spread alone
  is not "blank": the grey CRASH FLIP screen is footage.
- Resolutions in one archive range from 640×480 to 1280×960, at 25 to 60 fps.
- `heuristicVerdict` in `packages/core/src/classifier/` only pre-labels the dataset. Do not ship it
  as the detector or tune it to win the eval.

## One preprocessing, everywhere
- Preprocessing (scale to 480 px height, luma, the three 224×224 crops, ImageNet normalisation)
  is defined once in the core (CLS-04). The Python training code mirrors it, and the golden
  fixtures (CLS-12) prove the two agree. Changing either side without the other, or without
  re-running the fixtures, silently breaks the model on every platform.
- Never JPEG-encode or resize a frame between the frame source and the classifier. v1 did both,
  and that is part of why it failed on unfamiliar resolutions.
- Any change to weights, thresholds, features or the ONNX file bumps `detectorVersion` (CLS-11);
  the library uses it to decide which videos to re-scan.

## Artifacts and data
- `.onnx` files, datasets and frames stay out of git (`.gitignore` covers `*.onnx`,
  `datasets/`). A trained bundle reaches the apps only as a release pinned in `deps.json`
  (ADR 0008); `../models/<version>/` is the training workspace. Release it under the tag
  `detector-<detectorVersion>` with `+` written `_`, its reports offered as the model card:

  ```sh
  npm run deps -- release detector --tag detector-stage1-2_stage2-1 --notes-file notes.md \
    --offer <stage1 dir>/stage1-report.md --offer <stage2 dir>/stage2-report.md \
    <stage1 dir>/stage1.json <stage2 dir>/stage2.json <stage2 dir>/stage2.onnx
  ```
- Pretrained weights need a licence that allows redistribution in an MIT project (DS-08); record
  source and licence in the model card. "Downloads the latest" is not allowed.
- Seeds fixed and logged for training and for the dataset split.
- Users' videos never go into fixtures, logs or issues without their explicit consent (DS-11).

## Exporting the model
- Compare every ONNX export with PyTorch through onnxruntime on real crops before it ships
  (`fpvtrain stage2` refuses a difference over 1e-4). Under torch 2.14 the legacy exporter
  (`dynamo=False`) wrote a valid-looking graph whose output ignored its input.
- A random-init model is a poor parity check: its outputs barely vary, so a broken graph can look
  close. The tests use one, but the real check runs on the trained model.

## Running the model
- Load the ONNX session once per process and reuse it; a scan calls it hundreds of times.
- Inference never runs on a UI thread. In Electron that means the scan worker (see the
  [Electron guide](electron.md)), not the main process event loop or a renderer.
- `onnxruntime-node` is a native module: it needs the Electron rebuild and `asarUnpack`. The web
  build uses `onnxruntime-web` (WebGPU, falling back to WASM); Android uses
  `onnxruntime-android`, pinned to the desktop's version, inside `apps/mobile/modules/fpvnoise-media`. All three must pass the same golden fixtures.
- If the runtime cannot load, fall back to stage 1 only and tell the user (CLS-14). Never crash
  the scan.
