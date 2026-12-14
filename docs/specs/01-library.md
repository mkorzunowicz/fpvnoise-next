# 01 — Library

The library is the list of videos the user is working on, with each video's timeline and links.
v1 called it the playlist and stored it as an `.m3u8` file.

## Adding videos

- **LIB-01** `partial: picker and drag and drop; no CLI yet` The user MUST be able to add videos by file picker, by drag and drop, and (CLI) by
  path arguments.
- **LIB-02** `done` Adding a folder MUST add every video inside it, recursively.
- **LIB-03** `done` Only video files are added. The default extensions are `.mp4 .mov .avi .ts .mkv`,
  case-insensitive. Other files are skipped silently. (v1 tried to open every file.)
- **LIB-04** `done` Adding a video that is already in the library MUST NOT duplicate it. Paths compare as
  normalised absolute paths, case-insensitively on Windows and macOS.
- **LIB-05** `done` On add, the app MUST probe the video (duration, resolution, frame rate, codec,
  container). A file that cannot be probed is listed with an error state instead of failing the
  whole add.

## Ordering and finding

- **LIB-06** `done` The default order is natural sort by file name, so `ORQA0010` comes after
  `ORQA0009`. The same order is used for batch scanning and batch output.
- **LIB-07** `done` The user SHOULD be able to filter the list by text.
- **LIB-08** `done` Each entry SHOULD show a thumbnail taken a few seconds into the first clean segment,
  or at 3 s if the video has not been scanned.

## Entry state

Each entry shows one of: *not scanned*, *scanning*, *scanned*, *edited* (the user changed the
detected timeline), *missing* (the file is gone, or cannot be read: a locked or unplugged drive),
*error*.

- **LIB-09** `done` A missing file MUST stay in the library, marked *missing*, until the user removes
  it. Its timeline is kept.
- **LIB-10** `done` The user MUST be able to remove entries. Removing an entry never touches the file on
  disk.

## Persistence

- **LIB-11** `done` The library MUST be saved automatically after every change (add, remove, scan
  finished, timeline edited, link changed). No explicit "save" step.
- **LIB-12** `done` The format is versioned JSON:

```jsonc
{
  "format": "fpvnoise-library",
  "version": 1,
  "entries": [
    {
      "path": "D:/dvr/ORQA0722.MP4",
      "sizeBytes": 123456789,
      "modifiedAt": "2023-03-19T10:12:00Z",
      "media": { "durationMs": 300040, "width": 720, "height": 480, "fps": 29.97, "codec": "h264", "container": "mp4",
                 "recordedAt": "2023-03-19T10:07:00.000Z" }, // when the container says (LNK-06)
      "timeline": {
        "segments": [ { "startMs": 0, "endMs": 182300, "origin": "detected" } ],
        "scan": { "detectorVersion": "1.0.0", "stepMs": 5000, "finishedAt": "2026-12-09T10:00:00Z" },
        "edited": false,
        // optional: kept ranges before post-processing, so new settings apply without a scan (DET-04)
        "raw": [ { "startMs": 400, "endMs": 182300 } ]
      },
      "next": "D:/dvr/ORQA0723.MP4",
      // optional: an automatic join to check, and why (LNK-06)
      "checkNext": { "kind": "datesOnly", "similarity": 0.62 }
    }
  ]
}
```

A segment where a flight starts MAY carry `"skip": true`: the user left that flight out of saving
(OUT-18).

- **LIB-13** `done` If a file's size or modification time changes, its timeline MUST be marked stale.
  It is not deleted, but scanning again is offered.
- **LIB-14** `done` Recording `detectorVersion` lets the app offer to re-scan after a better model ships,
  replacing v1's global "redo prediction" switch. Entries marked *edited* are never re-scanned
  without asking.
- **LIB-15** `partial: desktop, web and Android` Where the library is stored is platform-specific: the app data folder on desktop,
  IndexedDB/OPFS on the web, the app sandbox on mobile.
- **LIB-16** `todo` The app MAY also write a sidecar file `<video>.fpvnoise.json` next to each video
  holding that video's timeline and link. That keeps the work with the footage when an SD card or
  folder moves between machines or platforms. **Open question:** default on or off?

## Import from v1

- **LIB-17** `dropped: v1 had few users, decided 2026-12-13` The desktop app would have imported a v1 playlist
  (`%APPDATA%\Unosquare FFME-Play\ffme.m3u8`), whose `noise-timeline` attribute held
  `durationTicks|start:duration;...|endFilePath` (1 tick = 100 ns), `endFilePath` becoming `next`.
