# 06 — Output (cutting and joining)

## Output plan

The core turns the library into an **output plan**: a list of files to write, where each file is
an ordered list of parts. A plain cut is a file with one part. A flight across a chain is a file
with several parts from several videos. The platform cutter only executes the plan.

```ts
interface OutputPart { source: string; startMs: number; endMs: number }
interface OutputFile { path: string; parts: OutputPart[] }
```

v1 did splitting and merging as two interleaved steps with temporary files, which is where its
chain bugs came from. Building the whole plan first lets the core validate it and lets tests check
it without touching any files.

- **OUT-01** `done` `planOutput(library, options)` is a pure core function. Tests cover single segments,
  chains of 2, 3 and 4 videos, pass-through videos (LNK-08), and videos with no segments.
- **OUT-02** `done` Planning fails with a clear reason (and writes nothing) if a link points to a video
  that is missing, unscanned, or not compatible for stream copy (LNK-02).

## Naming and location

- **OUT-03** `partial: web saves a dropped video's flights only to a folder picked in Settings` The default output folder is `split/` next to the source video. It MAY be set to any
  folder.
- **OUT-04** `done` Default name: `<first source name>_<n>.<ext>`, with `n` counting flights from 1 in
  each source video's order. A flight that spans videos takes the name of the video where it
  starts. The pattern is configurable: `{name}` is the first source's name, `{n}` the flight
  number. A pattern without `{n}`, or with path characters, is refused (OUT-02).
- **OUT-05** `done` Existing files are never overwritten silently. The default is to skip with a warning;
  "overwrite" is an explicit option.

## Writing files

- **OUT-06** `done` Output is stream copy by default (no re-encoding), so quality is identical to the
  source. Re-encoding is an explicit choice (OUT-15).
- **OUT-07** `done` Times are passed to the cutter in milliseconds; nothing in the chain rounds them to
  seconds (v1 lost up to 1 s at each end).
- **OUT-08** `done: smart cut not built` Stream copy can only start a file on a keyframe. By default the start is moved back to
  the previous keyframe, so the file begins with a few frames of noise rather than a corrupt or
  frozen picture. The end is exact. A later *smart cut* option MAY re-encode only the first partial
  GOP for an exact start.
- **OUT-09** `done` Each output file is written to a temporary name and renamed only after the cutter
  reports success **and** a probe of the result shows the expected duration (within one GOP).
  On failure, the temporary file is removed and nothing else is touched.
  The web app copies the checked file into place instead of renaming it (Chrome refuses a
  rename from a worker, which has no user activation), through a writable that replaces the
  target only when it closes, so the copy lands whole or not at all (it is not probed again); the temporary file is then removed.
- **OUT-10** `done` Source videos are never modified, moved or deleted by this process.
- **OUT-11** `done` Temporary files (such as FFmpeg concat lists) live in the OS temp folder, have unique
  names, and are always removed. (v1 reused a fixed `merge.txt` in the FFmpeg folder.)
- **OUT-12** `partial: web cancels between files and parts, not within one` Output is cancellable between files and SHOULD be cancellable within a file. Cancelling
  leaves only completed files.
- **OUT-13** `done` The result of a batch is a report listing each output file with its parts, its size,
  and the space saved compared to the sources. Its totals give the noise time removed and the
  space saved, each also as a share of the source videos the written files came from (each source
  counted once; files that failed are left out).

## Choosing flights

- **OUT-18** `done` The user can leave a flight out of saving, from its card in the flights panel. Every
  flight starts chosen. A left-out flight stays on the timeline, shown as left out, and keeps its
  number, so the names of the others do not change (`_1`, `_3` when flight 2 is left out). The
  choice is stored on the segment where the flight starts (`skip`, LIB-12) and saved with the
  library. It is not a timeline edit: it does not mark the video *edited* (LIB-14), and anything that
  rebuilds the segments clears it: a new scan, or changed detection settings (DET-04).

## Optional: re-encoding

Most DVRs compress lightly while recording (MJPEG AVI files run at 20-35 Mbit/s), so a re-encoded
flight can be far smaller than a stream copy. It costs time and some quality, so it is opt-in.

- **OUT-15** `partial: desktop; not yet web` The user MAY choose to re-encode instead of stream copy, picking the codec
  (H.264, HEVC, AV1), a maximum height (the source's, 1080, 720 or 480; never scaled up) and a
  video bitrate. Re-encoded files are MP4 with AAC audio, whatever the source container. A
  hardware encoder is used when one works on the machine (found by a trial encode, not by the
  build's list), otherwise a software encoder in the LGPL build: OpenH264 for H.264, SVT-AV1 for
  AV1. HEVC has no working software encoder in the build, so it is offered only with hardware.
  GPL encoders (x264, x265) are never used (ADR 0004).
- **OUT-16** `done` A re-encoded file starts exactly at the segment start (no move back to a
  keyframe, OUT-08) and is verified and renamed like any output (OUT-09…OUT-11).
- **OUT-17** `partial: progress is tested; cancelling mid-file is not (test clips encode too fast)` Re-encoding reports progress within a file and is cancellable within it.

## Optional: removing the originals

- **OUT-14** `todo` The app MAY offer to delete or move source videos after a successful batch, to
  actually free the space. This MUST be a separate, explicit step that lists the files and asks for
  confirmation. It is not part of the first release.
