# ADR 0002 — ONNX model, ONNX Runtime on every platform

**Status:** accepted

## Context

The v1 model is an ML.NET image classifier built on TensorFlow (95 MB). It runs on Windows .NET
only, and it is not reliable across resolutions.

## Decision

- Train in Python (PyTorch), export to ONNX.
- Run with ONNX Runtime: `onnxruntime-node` (CLI, Electron), `onnxruntime-web` (browser, WebGPU or
  WASM), on phones the platform libraries (`onnxruntime-android`; `onnxruntime-objc` on iOS) called
  from the app's own Expo native module. All MIT-licensed, maintained by Microsoft.
- The stage 1 feature model is not ONNX: it is a few weights in JSON evaluated by the core.

*Amended 2026-12-14:* phones call ONNX Runtime from our Expo module rather than through
`onnxruntime-react-native`, whose Android build file fails on Gradle 9 (`VersionNumber` is gone) and
takes whatever `onnxruntime-android` is newest instead of a pinned version.

## Consequences

- One model file for all platforms; golden fixtures (CLS-12) check that each runtime agrees.
- Target model size is under 10 MB, which also matters for the web download.
- The ML.NET model is not converted. It is used only to pre-label the new dataset (DS bootstrap).
