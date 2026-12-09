# ADR 0001 — One TypeScript core, platforms behind ports

**Status:** accepted

## Context

v1 was a WPF app on .NET with FFME for decoding and ML.NET for classification, so it only ran on
Windows. Its detection logic lived in UI command handlers and drove the on-screen player. The goal
is Windows, macOS and Linux first, then web, iOS and Android, reusing one implementation of the
logic.

## Decision

- All product logic (scanning, timelines, linking, output planning, preprocessing, stage 1
  classification) is one TypeScript package, `packages/core`, with no I/O and no platform APIs.
- The core depends on three ports (`FrameSource`, `CnnRunner`, `Cutter`) that each platform
  implements.
- npm workspaces monorepo: `packages/*` for shared code, `apps/*` for CLI, desktop and Expo.

## Consequences

- TypeScript runs unchanged in Node (CLI, Electron), browsers and React Native (Hermes).
- The core is tested with fakes, which v1 never had.
- Heavy work (decoding, inference, cutting) is native on every platform; the core only moves small
  buffers and decisions, so TypeScript speed is not the bottleneck.
- Alternatives considered: staying on .NET (Avalonia/MAUI) reuses more v1 code but is weak on
  mobile and web; a Rust core is fastest but the steepest to build and to bind on mobile.
