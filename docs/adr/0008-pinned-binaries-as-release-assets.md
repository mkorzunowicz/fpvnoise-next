# ADR 0008 — Detector bundles, libav.js and FFmpeg are pinned release assets

**Status:** accepted (2026-12-17)

## Context

Three things the apps need are not in git: the **detector bundle** (stage 1 JSON, stage 2 JSON and
ONNX, about 6 MB), our **libav.js** build (`tools/libav-build`, about 3 MB, built with Docker) and the
**native FFmpeg** LGPL build (about 170 MB per platform). Each was put in place by hand: the
detector copied from `../models/current` beside the repo, libav.js built locally, FFmpeg downloaded
from BtbN's `latest` tag, which BtbN replaces. Nothing tied a commit to the binaries it was meant to
run with: the code moved to stage1-1 while `../models/current` stayed on stage1-0, a fresh clone,
worktree or CI had none of them, and a checksum pinned against BtbN's `latest` stops matching.

`docs/agents/ml.md` already said models ship as release assets with a SHA-256 in a checked-in
manifest; no release existed.

## Decision

- **`deps.json`** at the root pins each binary to a release tag of this repo and lists every
  asset with its SHA-256; per-platform assets (FFmpeg) name their platform (`win32-x64`, …).
  Changing a pinned binary is a commit that changes `deps.json`, reviewed like code.
- **`npm run deps -- fetch`** downloads what `deps.json` pins into `.cache/<name>/` (`detector`,
  `libav`, `ffmpeg`), checks every SHA-256 before anything replaces the cache, and records the
  tag in the folder; a folder already at the pinned tag is left alone. `FPVNOISE_DETECTOR_DIR`,
  `FPVNOISE_LIBAV_DIR` and `FPVNOISE_FFMPEG_DIR` still override the cache, to try an unreleased build.
- **`npm run deps -- release`** publishes the given files as a new version and writes their entry
  into `deps.json`; files offered beside them (the LGPL source, a model card) are published but not
  pinned. "Download the latest" is never used.
- **Tags**: `detector-<detectorVersion>` with `+` written `_` (`detector-stage1-1_stage2-1`), so the
  tag follows from the version; `libav-<libav.js version>-<n>`; `ffmpeg-<FFmpeg version>-lgpl-<n>`.
  Assets keep the same names in every release. These releases are never marked latest, and a
  published asset is never replaced: a fix is a new tag.
- **FFmpeg is re-hosted** on our releases, unchanged from BtbN's LGPL build, so the pin cannot
  vanish. Each release carries the LGPL source offer (ADR 0004): libav.js releases include the
  `source/` files `tools/libav-build` writes; FFmpeg releases link the exact source of the build.
- **Per app**: the web build bundles the detector and libav.js (browsers cannot fetch GitHub
  release assets across origins). Desktop installers bundle FFmpeg and a starter detector, copied
  from `.cache` into the resources the packaged app already reads, once the desktop app gets its
  packaging. Updating
  the detector of an installed app from a newer release is a later step with its own issue; it
  needs this repo to be public, which is decided.
- The detector weights may be published: the training set is the author's own footage.

## Consequences

- A clone, worktree or CI run gets the right binaries with one command; tests can run it first.
- Training stays where it is (`../models/<version>/`); only a released bundle reaches the apps.
- Platforms without a pinned FFmpeg (macOS for now) still set `FPVNOISE_FFMPEG_DIR` by hand.
- Downloads need the repo to be public, or `gh` signed in while it is private.
- GitHub picks a release to show as Latest when none is marked; until the first app release
  (marked latest) takes it, that is one of these. Nothing of ours asks for latest.

Alternatives looked at: Git LFS (bandwidth quotas on every clone, and build hosts must support it);
a second repo for the binaries (still needs LFS or releases, and adds a repo to keep in step).
