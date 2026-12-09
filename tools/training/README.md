# tools/training

Trains the noise detector from a reviewed dataset written by [`tools/dataset`](../dataset/README.md)
(spec: [09-dataset](../../docs/specs/09-dataset.md), [03-classifier](../../docs/specs/03-classifier.md)).
Read the [ML guide](../../docs/agents/ml.md) before changing anything that moves a score.

```sh
cd tools/training
py -3.11 -m venv .venv                      # python3.11 -m venv .venv on macOS and Linux
.venv/Scripts/python -m pip install -r requirements.txt   # .venv/bin/python elsewhere
.venv/Scripts/python -m pytest -q
.venv/Scripts/python -m fpvtrain stage1 --dataset /path/to/datasets/v0 --out /path/to/models/stage1-0 --version stage1-0
.venv/Scripts/python -m fpvtrain stage2 --dataset /path/to/datasets/v0 --stage1 /path/to/models/stage1-0/stage1.json \
  --out /path/to/models/stage2-0 --version stage2-0
```

`requirements.txt` pins the CUDA 12.6 build of PyTorch (Windows and Linux with an NVIDIA GPU). On
macOS, or without a GPU, install the same `torch` and `torchvision` versions from PyPI without the
`+cu126` suffix; training then runs on the CPU, much slower.

## Stage 1 (DS-07, CLS-05, CLS-06)

A logistic regression over the five stage 1 features in `samples.jsonl`. The TypeScript core
computed them at extract time, so they are read, not recomputed: one definition of each feature.

- Target: cut (noise, blank) against kept (clean, breakup).
- Fitted on train + val. Unreviewed frames within 5 s of a label boundary are skipped (DS-06).
- Thresholds come from out-of-fold predictions, five folds grouped by video: `highThreshold` sits
  above every kept frame (DS-10: no footage lost), `lowThreshold` lets at most 1% of cut frames
  through as clean (`--max-kept-noise`). Frames in between go to stage 2.
- Above `highThreshold`, a luma spread below `blankLumaStd` is blank, otherwise noise.

Output, in `--out` (keep it out of git):

```text
stage1.json          the bundle: feature order and transforms, scaler, weights, thresholds, version
stage1-report.json   test-set counts per device, against the pre-label heuristic
stage1-report.md     the same as a table
```

The report counts frames. "Wrongly cut" (kept footage the detector would cut) stands in for lost
flight time and "kept noise" for kept noise time, until test videos have reviewed time ranges.

A frame the fitted model strongly disagrees with is often mislabelled: the first fit on v0 found
two near-black frames approved as clean, which alone held `highThreshold` at 0.9998.

## Stage 2 (DS-08, CLS-03, CLS-07, CLS-09)

MobileNetV3-small with torchvision's ImageNet weights (`MobileNet_V3_Small_Weights.IMAGENET1K_V1`,
BSD-3-Clause), fine-tuned on the reviewed frames with four outputs: clean, breakup, noise, blank.

- Input: three 224x224 crops of the 480 px high frame (left, centre, right, vertically centred,
  native pixels, no resize), ImageNet-normalised (`fpvtrain/crops.py`, CLS-03). The softmax is
  averaged over the three crops (CLS-07).
- Training: one random crop per frame after the CLS-09 augmentations (`fpvtrain/augment.py`):
  rescale 0.5x to 2x with aspect change, colour jitter, blur, OSD-like text, JPEG re-compression,
  mirror. Loss weighted by class. The epoch with the lowest val loss is kept. Seed in `stage2.json`.
- Decision: a frame is cut when p(noise) + p(blank) is above `cutThreshold`, set on val above every
  kept frame (DS-10) and never below 0.5.
- Export: `stage2.onnx`, input `crops` (n, 3, 224, 224) float32, output `probs` (n, 4) softmax,
  opset 18, from the `torch.export`-based exporter. The legacy exporter (`dynamo=False`) wrote a
  graph whose output ignored its input under torch 2.14; every export is now compared with PyTorch
  through onnxruntime and refused if they differ by more than 1e-4.

Output, in `--out`:

```text
stage2.onnx          the model
stage2.json          classes, input and crop rule, normalisation, cutThreshold, ONNX SHA-256, weights source, settings
stage2-report.json   test-set counts per device: stage 2 alone, and stage 1 + stage 2 (the detector), plus a confusion table
stage2-report.md     the same as tables
```

## Golden verdicts (CLS-12)

`packages/core/src/classifier/fixtures/stage1-golden.json` holds a bundle, a few feature vectors
and the verdict fpvtrain gives each. The core's `stage1.test.ts` and `tests/test_golden.py` both
check it, so the Python and TypeScript evaluations cannot drift apart. After changing how a
verdict is computed on either side, regenerate it and check that both suites still pass:

```sh
.venv/Scripts/python -m fpvtrain golden-stage1 --bundle /path/to/models/stage1-0/stage1.json \
  --out ../../packages/core/src/classifier/fixtures/stage1-golden.json
```
