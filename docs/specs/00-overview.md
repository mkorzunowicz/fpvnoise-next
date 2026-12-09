# 00 — Overview

## Problem

Analog FPV goggles and DVRs record whatever the receiver outputs. Between battery packs, or
whenever the signal drops, that output is static noise (or, on some goggles, a blank "no signal"
screen). Pilots end up with hours of footage where a large share is noise:

- noise is close to incompressible, so it takes a lot of disk space;
- DVRs split recordings every few minutes, so one flight often spans two or more files;
- trimming by hand across hundreds of files is not realistic.

## What the product does

1. **Detect**: find which parts of each video are real footage and which are noise.
2. **Review**: show the result on a timeline that the user can correct.
3. **Link**: recognise when a flight continues in the next file.
4. **Output**: write each flight to its own file, losslessly (stream copy, no re-encode), joining
   flights that span several files.

## Platforms and phases

| Target | Phase | Notes |
|---|---|---|
| CLI (Windows, macOS, Linux) | 3 | First consumer of the core; batch use and dataset work |
| Desktop app (Windows, macOS, Linux) | 4 | Replaces the WPF app |
| Web app | 5 | Runs in the browser; reuses the core |
| iOS, Android | 6 | Expo app; the web app may share its UI (see [plan](../plan.md)) |

## Spec index

| Spec | Area | ID prefix |
|---|---|---|
| [01-library](01-library.md) | Adding videos, the library, persistence | `LIB` |
| [02-detection](02-detection.md) | Scanning a video for noise | `DET` |
| [03-classifier](03-classifier.md) | Deciding whether one frame is noise | `CLS` |
| [04-timeline](04-timeline.md) | Segments and how the user edits them | `TL` |
| [05-linking](05-linking.md) | Joining flights across files | `LNK` |
| [06-output](06-output.md) | Cutting and joining files | `OUT` |
| [07-desktop-app](07-desktop-app.md) | Desktop UI, playback, shortcuts | `APP` |
| [08-cli](08-cli.md) | Command-line interface | `CLI` |
| [09-dataset](09-dataset.md) | Collecting and labelling training data | `DS` |
| [10-platform-adapters](10-platform-adapters.md) | What each platform must implement | `PA` |

Requirements use **MUST / SHOULD / MAY**. Each has an ID so tests, issues and commits can refer to
it (for example `DET-04`).

## Glossary

| Term | Meaning |
|---|---|
| **Video** | One source file from a DVR or goggles. Never modified. |
| **Noise** | Static from a lost analog signal. Cut out. |
| **Blank** | A solid "no signal" screen some goggles show instead of static. Treated like noise. |
| **Breakup** | Real footage with heavy interference. Kept (it is part of the flight). |
| **Clean** | Normal footage. Kept. |
| **Segment** | A time range of one video that is kept. Was `TimeLineEvent` in v1. |
| **Timeline** | All segments of one video plus its duration. |
| **Link** | A statement that video A's last segment continues in video B's first segment. |
| **Flight** | One output file: a segment, or linked segments joined across videos. |
| **Scan** | Running detection over a whole video to produce a timeline. |
| **Core** | The platform-free TypeScript package (`packages/core`). |
| **Adapter** | A platform implementation of a core port (frame source, classifier, cutter). |

## Lessons from v1 (FPV Noise Detector, WPF)

The v1 analysis found these problems. The specs are written so the new version cannot repeat them:

- Detection drove the on-screen player (seek, poll for a frame, retry, reopen). Detection is now
  headless: [10-platform-adapters](10-platform-adapters.md).
- Chains of three or more linked files broke, and merging deleted intermediate files without
  checking FFmpeg's exit code. Output is now a declarative plan that the core validates:
  [06-output](06-output.md).
- Cut times were rounded down to whole seconds. All times are integer milliseconds end to end.
- The model failed on resolutions it had not seen, partly because frames were resized
  inconsistently and JPEG-compressed before classification. Preprocessing is now defined once:
  [03-classifier](03-classifier.md).
- Bitmaps were never released during long scans. Frame buffers have explicit ownership.

## Out of scope (for now)

- Re-encoding or compressing the kept footage.
- Colour adjustments in the player (contrast, brightness, saturation), and recording packets to
  a transport stream, both v1 features. See [07-desktop-app](07-desktop-app.md).
- Digital FPV systems (DJI, Walksnail, HDZero). Their signal loss looks different. They MAY be
  added later as extra classes.
