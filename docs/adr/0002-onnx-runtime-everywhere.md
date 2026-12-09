# ADR 0002 — ONNX model, ONNX Runtime on every platform

**Status:** accepted

## Context

The v1 model is an ML.NET image classifier built on TensorFlow (95 MB). It runs on Windows .NET
only, and it is not reliable across resolutions.

## Decision

- Train in Python (PyTorch), export to ONNX.
- Run with ONNX Runtime: `onnxruntime-node` (CLI, Electron), `onnxruntime-web` (browser, WebGPU or
  WASM), `onnxruntime-react-native` (iOS, Android). All MIT-licensed, maintained by Microsoft.
- The stage 1 feature model is not ONNX: it is a few weights in JSON evaluated by the core.

## Consequences

- One model file for all platforms; golden fixtures (CLS-12) check that each runtime agrees.
- Target model size is under 10 MB, which also matters for the web download.
- The ML.NET model is not converted. It is used only to pre-label the new dataset (DS bootstrap).
