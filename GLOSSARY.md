# FPV Noise

Finding the analog static in FPV DVR recordings, keeping the flights, and writing them out
without re-encoding.

## Footage

**Video**:
One source file from a DVR or goggles. Never modified.
_Avoid_: clip, recording, file (when the video is meant)

**Noise**:
Static from a lost analog signal. Cut.
_Avoid_: static (in code), garbage

**Blank**:
A solid "no signal" screen some goggles show instead of **Noise**. Cut, like **Noise**.
_Avoid_: black frame

**Breakup**:
Real footage with heavy interference. Kept, because it is part of the **Flight**.
_Avoid_: partial noise, glitch

**Clean**:
Normal footage. Kept.

## Results

**Segment**:
A time range of one **Video** that is kept.
_Avoid_: event, part, cut (v1 called it `TimeLineEvent`)

**Timeline**:
All **Segments** of one **Video**, plus its duration.

**Link**:
The statement that a **Video**'s last **Segment** continues in another **Video**'s first **Segment**.
_Avoid_: continuation, end file (v1 called it `EndFile`)

**Join to check**:
A **Link** made automatically on weaker evidence (frames only close, or recording times that disagree),
marked with its reason until the user keeps or unlinks it (LNK-06).
_Avoid_: unverified link, uncertain link

**Flight**:
One output file: a **Segment**, or linked **Segments** joined across **Videos**.
_Avoid_: split, output part

**Output plan**:
The list of **Flights** to write, each with its ordered parts.

## Work

**Scan**:
Running detection over a whole **Video** to produce its **Timeline**.
_Avoid_: prediction (v1's word), analysis

**Suspicious sample**:
A coarse sample the **Scan** keeps although its `pNoise` is 0.5 or more (DET-14).
_Avoid_: unsure (stage 1's word for a frame it leaves to stage 2)

**Closer look**:
The extra samples, every `stepMs / 5`, the **Scan** takes on both sides of a **Suspicious sample**.
_Avoid_: thorough mode (DET-06, a different idea), refine (that is bisection)

**Detector bundle**:
The stage 1 weights, thresholds and stage 2 model, versioned together as one `detectorVersion`.
_Avoid_: model (when the whole bundle is meant)

**Library**:
The **Videos** the user is working on, with their **Timelines** and **Links**.
_Avoid_: playlist (v1's word), project

## Code

**Core**:
The platform-free TypeScript package, `packages/core`.

**Port**:
An interface the **Core** needs from a platform: frame source, CNN runner, cutter.

**Adapter**:
One platform's implementation of a **Port**.

**Pinned binary**:
A file the apps need that git does not hold (a **Detector bundle**, libav.js, FFmpeg), pinned in
`deps.json` to a release tag and SHA-256 and fetched into `.cache/<name>/` (ADR 0008).
_Avoid_: asset (GitHub's word for any release file), dependency (npm's)

**Engine**:
The four coarse operations a UI asks of a platform: probe, scan, save, thumbnail. The **Core**
builds one from the **Ports** (ADR 0006); the desktop app reaches it through IPC.
_Avoid_: backend, service

**Library store**:
The **Library** plus the work on it (scans and saves in progress, undo, errors), observed by every
UI through snapshots (ADR 0006).
_Avoid_: app state, view model
