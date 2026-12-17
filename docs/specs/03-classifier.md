# 03 — Frame classifier

Decides what one moment of video is: **clean**, **breakup**, **noise** or **blank**.
Noise and blank are cut. Clean and breakup are kept.

Chosen approach: a cheap feature-based check first, then a small neural network only for frames
the check is unsure about. See [ADR 0005](../adr/0005-two-stage-detector.md).

## Why v1 failed on other resolutions

- Static is a texture whose look depends on scale. Downscaling high-resolution noise averages it to
  grey; upscaling low-resolution noise makes it blocky. A model trained at one scale sees
  something else at another.
- v1 resized to 640 px height keeping the aspect ratio, so 4:3 and 16:9 sources reached the model
  in different shapes, and ML.NET then stretched them to its own input size.
- v1 JPEG-compressed every frame before classifying, which smears the fine detail that identifies
  static.
- Training and validation frames probably came from the same videos, so near-identical frames sat
  on both sides of the split. That would explain the reported 99.7% accuracy alongside poor
  real-world results.

Analog video is about 480 or 576 lines whatever the DVR's file resolution. So frames are brought
to that scale first.

## Preprocessing (identical on every platform)

- **CLS-01** `done` The frame source delivers RGB24 frames scaled to a height of **480 px**, keeping the
  aspect ratio, with no lossy compression in between.
- **CLS-02** `done` Stage 1 works on the luma (grey) version of that frame.
- **CLS-03** `done` Stage 2 takes three 224×224 crops: left, centre and right, vertically centred.
  Pixels are normalised with ImageNet mean and standard deviation.
- **CLS-04** `done` Preprocessing is implemented once, in `packages/core`, operating on the `RgbFrame`
  buffer. Adapters only decode and scale.

## Stage 1: features

Computed from two consecutive frames (`t` and the next frame), because noise changes completely
from one frame to the next while real footage does not.

| Feature | What it captures |
|---|---|
| Correlation between the two frames | Noise ≈ 0, footage high (v1's "similarity" mode) |
| Laplacian variance | Amount of fine detail |
| High-frequency energy ratio (FFT or block DCT) | Noise has a flat spectrum |
| Luma histogram entropy, mean and standard deviation | Blank screens: very low variance |

- **CLS-05** `done` A logistic regression (or a similarly small model) over these features gives
  `pNoise`. Its weights are trained in Python and shipped as JSON; evaluating it is plain
  TypeScript in the core with no ML runtime.
- **CLS-06** `done` If `pNoise < lowThreshold` → clean. If `pNoise > highThreshold` → noise or blank
  (blank if the luma standard deviation is below a small threshold). Otherwise go to stage 2.
  The thresholds come from training and are chosen so that stage 1 alone makes almost no
  mistakes on the validation set.
- **CLS-15** `done` A frame that is not flat and whose next frame repeats it exactly is **frozen**: it
  has no correlation, like the last frame of a video, so stage 1 is unsure and stage 2 decides.
  Some goggles freeze on a frame of static, often under a flat no-signal block, while the signal
  is lost (ORQA0534, 113-138 s); a correlation of 1 there read as steady footage. Stage 1 neither
  trains on nor decides frames without a correlation.

## Stage 2: CNN

- **CLS-07** `done` A small image model (MobileNetV3-small or EfficientNet-Lite0 class, under 10 MB)
  with four outputs: clean, breakup, noise, blank. The softmax over the three crops is averaged.
- **CLS-08** `partial: Node; Android and the web run it, golden fixtures not yet checked there; iOS later` It ships as ONNX and runs through ONNX Runtime on every platform (Node, web,
  React Native). See [ADR 0002](../adr/0002-onnx-runtime-everywhere.md).
- **CLS-09** `done` Training uses the augmentations that address the resolution problem: random rescale
  from 0.5× to 2× before the crop, random JPEG/H.264-like compression, blur, aspect-ratio changes,
  colour jitter and OSD-like text overlays.

## Contract and tests

- **CLS-10** `done` The classifier port returns
  `{ label, pNoise, stage: "features" | "cnn" }`. The scanner only uses
  `label ∈ {noise, blank}` to decide what to cut; `pNoise` is kept for display and debugging.
- **CLS-11** `done` A detector bundle has a version (`detectorVersion`) that covers the feature weights,
  thresholds and ONNX file together. It is recorded with every scan (LIB-14).
- **CLS-12** `partial: stage 1, crops and ONNX fixtures; not run on every adapter (#5)` A set of golden fixtures (raw frames with expected label and `pNoise` within a
  tolerance) MUST pass on every adapter. This is what proves that Node, web and mobile give the
  same results.
- **CLS-13** `todo` Accuracy is reported per source device (goggles/DVR model) on a test set of
  **whole videos** not used in training ([09](09-dataset.md)). The release bar is set in phase 2
  once a baseline exists.

## Fallback

- **CLS-14** `done` If the ONNX runtime cannot load on a platform, the app MAY run with stage 1 only and
  say so. That is still better than v1's similarity mode, which is a single one of these features.
