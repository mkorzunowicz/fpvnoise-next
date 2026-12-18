# Media adapters (FFmpeg and platform media APIs)

Hazards in the code that decodes frames and cuts files: `packages/ffmpeg/` (Node, shared by the
CLI, desktop app and dataset tools), and later the web (WebCodecs, our LGPL libav.js build in `tools/libav-build`) and the mobile
native modules under `apps/<name>/src/adapters/`.
Spec: [10-platform-adapters](../specs/10-platform-adapters.md) and [06-output](../specs/06-output.md).
Every line here is a v1 bug, a spec rule, or something learned building the adapter.

## Running FFmpeg
- Start `ffmpeg`/`ffprobe` with an **argument array** (`spawn(bin, args)`), never a shell string.
  DVR paths contain spaces, quotes and non-ASCII characters; v1 built one string with quotes.
- Resolve the bundled binary's path from the app's resources (see the Electron guide), never
  from `PATH` and never a hard-coded folder (v1 fell back to `c:\ffmpeg`).
- Check the exit code **and** stderr of every run. A non-zero exit is a failed step for that
  video, reported on its entry; nothing that depends on the output may run after it.
- Read stdout and stderr concurrently. A full stderr pipe blocks FFmpeg forever on long files.
- Kill the child process when the operation is cancelled and when the app quits.

## Frames
- An input `-ss` already counts from the container's start time: pass the time from the start,
  never `startMs` added (that read every frame `startMs` late on MPEG-TS and offset MP4s).
- Frame-accurate extraction puts `-ss` **before** `-i` (fast input seek, then decode to the exact
  frame), outputs `-f rawvideo -pix_fmt rgb24` to stdout, and scales with `scale=-2:480`. Return
  the frame's real time, not the requested one (DET-02).
- Times go to FFmpeg as seconds with millisecond precision (`(ms / 1000).toFixed(3)`), converted
  in the adapter only. v1 used `hh:mm:ss` and lost up to a second per cut.

## Cutting and joining
- Stream copy only (`-c copy`). A copied file can only start on a keyframe; use the
  `keyframes()` port to move the start back to the previous one (OUT-08), never forward past
  footage.
- Write to a temporary name, probe the result, and rename only if its duration matches the plan
  (the web copies it into place instead: Chrome refuses `move()` in a worker, OUT-09)
  (OUT-09). Remove the temporary file on any failure.
- Concat lists and other temp files go in the OS temp folder with unique names, and are always
  removed (OUT-11). v1 reused a fixed `merge.txt` and could merge the wrong files.
- Never modify, move or delete a source video (OUT-10). Never overwrite an existing output unless
  the user chose overwrite (OUT-05).
- In concat list files, escape single quotes in paths (`'` becomes `'\''`).
- The concat demuxer keeps the first file's time base and does not rescale the others: give every
  MP4 piece one with `-video_track_timescale` (`pieceArgs`). One Runcam wrote PICT0374 at 1/125000
  and PICT0375 at 1/12500; the join squeezed the second file into the first's last moment, and
  only the duration check (OUT-09) noticed.

## Licensing
- Bundle only an **LGPL** FFmpeg build (ADR 0004): on desktop a separate process; on the web the
  `tools/libav-build` wasm, loaded as its own replaceable file. A GPL build, or linking FFmpeg
  into the app's own code or bundle, changes the whole project's licence obligations: ask before
  either. After changing `tools/libav-build`, run its `verify.mjs`.

## Learned building packages/ffmpeg
- The real time of a returned frame comes from the `showinfo` filter's `pts_time` with `-copyts`;
  never assume the frame is at the requested time.
- Keyframes come from packet flags (`-show_entries packet=pts_time,flags`, `K`), not
  `-skip_frame nokey`, which some decoders ignore (mpeg4 returned every frame).
- A contact sheet made with the `fps` filter does not show the frame at exactly that time. To
  check what the adapter returns, write its frames out and look at them.
- Starting FFmpeg costs about 25 ms, more than decoding a frame, so `framesAt` serves many times
  in one process: one `-ss T -i uri` input per time, a `trim,scale,showinfo,setpts` chain each,
  joined with `concat`. Frames are matched to the `showinfo` lines by order, so the output keeps
  every frame with `-fps_mode passthrough`. The default constant-rate output drops frames closer
  than its rate and duplicates frames over a timestamp gap (DVR files have both), which gives a time
  the wrong pixels. Compare frame **pixels** with a reference decode, not only times: times matched
  while the data was a duplicate. Real recordings found this; the fixtures were constant-rate.
- An exact seek (`-ss` before `-i`) to a time after the last frame starts decodes **nothing**,
  though that frame is on screen until the video ends. A variable frame rate file's last frame can
  start before `duration − average frame length` (the scan's last sample), and the container's
  duration includes audio. So within 2 s of the end, a time that gets no frame gets the last one, found
  from the last packet's `pts_time` (no decoding); anywhere else it is still an error.

## Learned in the Chromium spike (web adapters)
Measured in Chrome with the `tools/libav-build` wasm on 720×480 files; see ADR 0004.
- Run libav.js in its default mode (it starts its own worker). Its direct mode (`noworker`)
  crashed the tab inside a module worker.
- In a worker, set `onmessage` before any top-level `await`; a message sent while the module is
  still awaiting is lost, and the page died.
- Close every `VideoFrame` as soon as the decoder hands it over: convert the frames you want in the
  output callback. Holding ~15 open crashed the tab.
- Take colour range and matrix from the stream (the H.264/HEVC SPS VUI; JPEG is full-range BT.601),
  never from `VideoFrame.colorSpace`: Chrome reported "limited BT.709" for a full-range BT.601
  stream, and libav.js leaves them unset without a decoder. Convert YUV to RGB in our code
  (`copyTo`), not through a canvas: that gave FFmpeg's pixels exactly; the canvas was up to 20 off.
- YUV to RGB matches FFmpeg pixel for pixel when `toRgb` (apps/web) copies swscale's x86 path:
  13-bit coefficients, `pmulhw` (floor), nearest chroma. The textbook formula was 3 levels off.
- Still open: sources above 480p. Shrinking the planes by area before converting comes within
  about 1.3 levels on real footage, not exactly: swscale's scaled path rounds its own way.

## Learned building the web app (apps/web)
- FFmpeg logic lives once, in `@fpvnoise/ffmpeg/recipes` (arguments, parsers, frame rules); the
  web runs it through libav.js's `ffprobe`/`ffmpeg` CLI, which writes its output with `-o`.
  Change a recipe there, never a copy in the web app.
- Chrome refuses a File System Access handle under a system folder (`AppData`, temp folders) with a
  SecurityError once it is read back from IndexedDB. Put browser test videos in an ordinary folder.
- `onnxruntime-web/webgpu` loads its `asyncify` wasm: let Vite serve it from the import and keep
  the package out of `optimizeDeps`. A session takes one `run` at a time: a second while one is
  going hung the scan, so `cnnRunner.ts` queues them.
- Speed (2-minute 720p videos, 32 threads): one worker runs libav.js calls, YUV conversion and stage 1
  on one thread, so scans get a worker each (`enginePool.ts`). Software `VideoDecoder`s of every
  worker share Chrome's one media service (four at once took three times as long each); H.264 is
  bit-exact, so it is decoded on `prefer-hardware` when `isConfigSupported` says so, and in
  software for a codec whose hardware frames are not YUV. What is left is libav.js reading packets
  through its own thread, about a third of a scan.

## Testing
- Adapter tests generate their fixture with FFmpeg (`lavfi` with `geq=lum='N*8'`, so brightness
  encodes the frame number) and compare against one plain sequential decode of the same file:
  an independent truth, not the adapter checking itself. Generating with a GOP needs
  `-sc_threshold 1000000000`, or every brightness step becomes a keyframe.
- Tests find FFmpeg through `FPVNOISE_FFMPEG_DIR` or `.cache/ffmpeg/bin` (`npm run deps -- fetch`), and fail (not skip)
  without it, so a missing FFmpeg never reads as a pass.
- In CI they must run on Windows, macOS and Linux (PA-01). A test that only runs on the
  developer's OS does not prove an adapter.
