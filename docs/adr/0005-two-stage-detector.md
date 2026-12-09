# ADR 0005 — Two-stage frame classifier

**Status:** accepted

## Context

Options considered for deciding whether a frame is noise:

| Option | Effort | Portable | Resolution-robust | Accuracy on hard frames |
|---|---|---|---|---|
| Retrain the ML.NET model | low | no | partly | medium |
| Small CNN, ONNX | medium | yes | yes, with the right preprocessing and augmentation | high |
| Hand-made features + tiny model, pure TS | low–medium | yes, no runtime | yes, by design | medium (dark footage, breakup) |
| **Features first, CNN when unsure** | medium | yes | yes | **highest** |

## Decision

Two stages ([03-classifier](../specs/03-classifier.md)): stage 1 features decide the clear cases
(most frames: obvious static, obvious footage); stage 2 CNN decides the rest.

## Consequences

- Scans are fast, because most frames never reach the CNN.
- The app still works if the ONNX runtime is unavailable (CLS-14).
- Two models to train and version together, as one detector bundle (CLS-11).
- Needs a new dataset, because v1's training images are gone ([09-dataset](../specs/09-dataset.md)).
