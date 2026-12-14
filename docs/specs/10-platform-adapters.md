# 10 — Platform adapters

The core needs three things from a platform. Each platform implements them once; everything else
(scanning, timelines, linking, planning, preprocessing, stage 1) is shared core code. The
interfaces live in [packages/core/src/ports.ts](../../packages/core/src/ports.ts).

| Port | Job |
|---|---|
| `FrameSource` | Probe a video; return the frame(s) at a time as RGB24 at a given height |
| `CnnRunner` | Run the stage 2 ONNX model on a tensor |
| `Cutter` | Execute one `OutputFile` from the output plan; report keyframe times |

The player is **not** a port. Playback is UI, and each app uses its platform's player.

## Implementations

| Port | Desktop (Electron / CLI, Node) | Web | iOS (Expo native module) | Android (Expo native module) |
|---|---|---|---|---|
| `FrameSource` | `ffmpeg`/`ffprobe` child process: `-ss T -i f -frames:v 2 -vf scale=-2:480 -f rawvideo -pix_fmt rgb24 pipe:1` | Packets from our libav.js build (every format below), decoded by WebCodecs (H.264, HEVC) or `ImageDecoder` (MJPEG) | `AVAssetImageGenerator`, zero time tolerance | `MediaExtractor` finds the frame times, `MediaMetadataRetriever.getScaledFrameAtTime(OPTION_CLOSEST)` decodes each; `MediaCodec` later for speed |
| `CnnRunner` | `onnxruntime-node` | `onnxruntime-web` (WebGPU, WASM fallback) | `onnxruntime-objc` in the native module (planned) | `onnxruntime-android` in the native module |
| `Cutter` | `ffmpeg -c copy` (concat demuxer for multi-part files) | The desktop cutter's `ffmpeg -c copy` arguments, run by our LGPL libav.js build; written with the File System Access API | `AVMutableComposition` + `AVAssetExportSession` passthrough | Media3 `Transformer` (trim optimisation) or `MediaExtractor` + `MediaMuxer` |
| Formats | Everything FFmpeg reads | MP4/MOV, AVI, MKV, TS (what `tools/libav-build` includes); not yet AAC audio in TS, which needs an AAC decoder | MP4/MOV only | MP4 (and what MediaExtractor reads) |

- **PA-01** `partial: FFmpeg adapter tested on Windows only, no CI` Every adapter MUST pass the shared adapter test suite: probe accuracy, frame at an
  exact time (checked against fixture videos with a visible frame counter), keyframe reporting,
  cut accuracy, and the classifier golden fixtures (CLS-12).
- **PA-02** `done` Adapters own and release native resources (decoders, frame buffers). A long batch MUST
  run with flat memory use.
- **PA-03** `partial: separate process; not yet bundled in an installer` On desktop, FFmpeg is a bundled LGPL build run as a separate process, never linked into
  the app. See [ADR 0004](../adr/0004-license-mit-with-lgpl-ffmpeg.md).

## Notes per platform

**Web.** FFmpeg on the web is libav.js built by [tools/libav-build](../../tools/libav-build/README.md)
(LGPL, no encoders; [ADR 0004](../adr/0004-license-mit-with-lgpl-ffmpeg.md)). It reads a `File`
in blocks and writes the output in chunks, so file size is not limited by wasm memory, and it runs
the desktop cutter's arguments with packet-identical output (`verify.mjs`). WebCodecs has no MJPEG
decoder, so MJPEG frames go through `ImageDecoder`. A Chromium spike on 720×480 files gave the
desktop's pixels (within 4 levels) once YUV is converted in our code with the colour range and
matrix read from the stream, at 12–43 ms per two-frame scan sample against the desktop's 55–87 ms;
the stage 2 model ran in 7.6 ms (WebGPU) or 12.6 ms (wasm). The rules this needs are in
[media.md](../agents/media.md). The web app is Chromium-only (File System
Access API) and points to the desktop app for speed and the full feature set. ffmpeg.wasm is not
used: its published core is GPL and builds the output in memory (2 GB limit).

**Mobile.** FFmpegKit, the usual way to get FFmpeg on mobile, was retired in 2025 and its
binaries withdrawn, so mobile uses the operating system's media APIs. AVFoundation and Android's
media stack do not read AVI/MJPEG; the app says so for those files instead of failing silently.
Videos come from the Files app or the system picker (SD card readers work on both).

**One UI for web and mobile.** Expo builds for iOS, Android and the web from one React Native
codebase, and picks adapter files by platform extension (`frameSource.web.ts`,
`frameSource.native.ts`). See [plan](../plan.md), phases 5–6.
