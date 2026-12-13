/**
 * Shared data model. All times are integer milliseconds.
 * Spec references: docs/specs/01-library.md, 04-timeline.md, 06-output.md.
 */

/** What one moment of video is. Noise and blank are cut; clean and breakup are kept (03-classifier). */
export type FrameLabel = "clean" | "breakup" | "noise" | "blank";

/** The classifier's answer for one moment of video. CLS-10. */
export interface FrameVerdict {
  label: FrameLabel;
  /** Probability of noise or blank, for display and debugging only. */
  pNoise: number;
  stage: "features" | "cnn";
}

/** A kept range of one video, half-open: [startMs, endMs). TL-01. */
export interface Segment {
  startMs: number;
  endMs: number;
  origin: "detected" | "manual";
  /** OUT-18: the flight starting here is left out of saving. Only on the segment where a flight starts. */
  skip?: true;
}

/** Facts about a video file, from probing it. LIB-05. */
export interface MediaInfo {
  durationMs: number;
  /** Duration of one frame, used for bisection precision and frame stepping. */
  frameDurationMs: number;
  width: number;
  height: number;
  fps: number;
  codec: string;
  container: string;
  /** LNK-06: when the recording started, as the container says (ISO 8601); left out when it does not. */
  recordedAt?: string;
}

/** Record of the scan that produced a timeline. LIB-14, CLS-11. */
export interface ScanInfo {
  detectorVersion: string;
  stepMs: number;
  finishedAt: string;
}

/** Kept segments of one video. Sorted, non-overlapping, within [0, durationMs]. TL-01. */
export interface Timeline {
  durationMs: number;
  segments: Segment[];
  scan?: ScanInfo;
  /** True once the user changed a detected timeline. TL-03. */
  edited: boolean;
  /** Kept ranges as the scan found them, before post-processing: new settings re-apply without a scan (DET-04). */
  raw?: { startMs: number; endMs: number }[];
}

export type EntryState = "not-scanned" | "scanning" | "scanned" | "edited" | "missing" | "error";

/** LNK-06: why a join needs checking: the recordings are far apart, or only the file dates support close frames. */
export type JoinCheck = { kind: "recordedApart"; gapMs: number } | { kind: "datesOnly"; similarity: number };

/** One video in the library. LIB-12. */
export interface LibraryEntry {
  path: string;
  sizeBytes: number;
  modifiedAt: string;
  media?: MediaInfo;
  timeline?: Timeline;
  /** Path of the video this one's last segment continues into. 05-linking. */
  next?: string;
  /** LNK-06: why the automatic join to `next` should be checked; left out once sure or kept by the user. */
  checkNext?: JoinCheck;
  error?: string;
}

/** On-disk library format. LIB-12. */
export interface LibraryFile {
  format: "fpvnoise-library";
  version: 1;
  entries: LibraryEntry[];
}

/** The codecs a flight can be re-encoded to (OUT-15). */
export type VideoCodec = "h264" | "hevc" | "av1";

/** OUT-15: re-encode instead of stream copy. MP4 with AAC audio; never scaled up past the source. */
export interface EncodeOptions {
  codec: VideoCodec;
  /** Scale down to this height when the source is taller; the source's height when left out. */
  maxHeight?: number;
  videoKbps: number;
}

/** One piece of an output file. 06-output. */
export interface OutputPart {
  source: string;
  startMs: number;
  endMs: number;
}

/** One file to write: a single cut, or a flight joined across linked videos. OUT-01. */
export interface OutputFile {
  path: string;
  parts: OutputPart[];
  /** OUT-18: left out of saving; only in a plan made with `includeSkipped`. */
  skipped?: true;
}
