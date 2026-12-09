# Media adapters (FFmpeg and platform media APIs)

Hazards in the code that decodes frames and cuts files: the `adapters/` folders of the CLI and
desktop app (FFmpeg), and later the web (WebCodecs, ffmpeg.wasm) and mobile native modules.
Spec: [10-platform-adapters](../specs/10-platform-adapters.md) and [06-output](../specs/06-output.md).
Applies from phase 3. Every line here is a v1 bug or a spec rule.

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
  (OUT-09). Remove the temporary file on any failure.
- Concat lists and other temp files go in the OS temp folder with unique names, and are always
  removed (OUT-11). v1 reused a fixed `merge.txt` and could merge the wrong files.
- Never modify, move or delete a source video (OUT-10). Never overwrite an existing output unless
  the user chose overwrite (OUT-05).
- In concat list files, escape single quotes in paths (`'` becomes `'\''`).

## Licensing
- Bundle only an **LGPL** FFmpeg build, run as a separate process (ADR 0004). A GPL build, or
  loading the FFmpeg libraries into the app process, changes the whole project's licence
  obligations: ask before either.

## Testing
- Adapters are tested against small fixture videos with a burned-in frame counter (PA-01), on
  Windows, macOS and Linux in CI. A test that only runs on the developer's OS does not prove an
  adapter.
