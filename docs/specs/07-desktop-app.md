# 07 — Desktop app

Windows, macOS and Linux. Replaces the WPF app. Layout follows v1: library panel, player,
timeline under the player, controls.

## v1 feature inventory

| v1 feature | Decision |
|---|---|
| Library (playlist) panel with thumbnails, search, drag and drop | **Keep** ([01](01-library.md)) |
| Scan one video / scan all | **Keep** ([02](02-detection.md)) |
| Link / unlink button, green when linked | **Keep** ([05](05-linking.md)) |
| Cut and save one video / all | **Keep** ([06](06-output.md)) |
| Timeline with draggable segment handles | **Keep** ([04](04-timeline.md)) |
| Settings: use similarity instead of model | **Drop.** Replaced by the two-stage classifier ([03](03-classifier.md)). |
| Settings: auto-link, step size, redo prediction | **Keep** (redo becomes per-detector-version, LIB-14) |
| Settings: seconds added before/after a cut | **Keep**, and implement it this time (DET-04) |
| Playback: play, pause, stop, seek, frame step, speed, volume, mute | **Keep** |
| Fullscreen (double-click, Escape) | **Keep** |
| Middle mouse button pause, mouse-wheel zoom | **Later** |
| Contrast / brightness / saturation keys | **Drop** |
| Screenshot (T) | **Later** |
| Record packets to a transport stream (W) | **Drop** |
| Auto-update | **Keep** (platform updater, phase 4 end) |
| Report issue / donate / home page links | **Keep** |

## Playback

- **APP-01** `done` Playback uses the platform's own video element. Detection never uses the player
  ([10](10-platform-adapters.md)).
- **APP-02** `partial: desktop; the web app says it cannot play these yet` Videos the player cannot play (some AVI/MJPEG DVR files in Chromium) are played from a
  low-resolution preview copy made by FFmpeg on demand and cached. Detection and output always use
  the original.
- **APP-03** `done` Frame stepping (← →) moves by one frame duration as reported by the probe.

## Keyboard shortcuts

| Key | Action |
|---|---|
| Space | Play / pause |
| ← / → | One frame back / forward |
| Shift + ← / → | 5 s back / forward |
| ↑ / ↓ | Playback speed up / down |
| + / − / M | Volume up / down / mute |
| F, double-click on video | Fullscreen; Escape leaves |
| [ / ] | Set start / end of the segment under the playhead |
| Ctrl/Cmd + Z, Ctrl/Cmd + Shift + Z | Undo / redo timeline edit |

- **APP-04** `done` Shortcuts do not fire while a text field has focus.

## Batch work and feedback

- **APP-05** `done` Long work (scan all, output all) runs in the background. The UI stays responsive, shows
  overall and per-video progress, and has one Cancel action that always works. (In v1, Stop did not
  cancel a batch output.)
- **APP-06** `done` Errors are listed per video in a panel, not as modal dialogs.
- **APP-09** `done` When a scan ends, the same panel says so in a box of its own: how many videos it
  scanned, how many failed and how long it took, or that it was cancelled.

## Settings

- **APP-07** `done` Settings persist between runs (v1's README listed this as a TODO).
- **APP-08** `done` Settings: step, min segment, bridge gap,
  padding, auto-link, output folder, output name pattern, overwrite policy, concurrency. Re-encoding
  (OUT-15) has its own panel, opened from the top bar, which shows the current choice.
