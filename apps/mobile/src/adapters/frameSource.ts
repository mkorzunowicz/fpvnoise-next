/**
 * The phone's FrameSource (docs/specs/10-platform-adapters.md): the Kotlin module, one native call
 * per batch. A batch cannot be interrupted, so a cancel waits for the batch in hand (DET-07).
 */
import type { CancelSignal, FrameRequest, FrameSource, MediaInfo, RgbFrame } from "@fpvnoise/core";
import { FpvnoiseMedia, type NativeProbe } from "../../modules/fpvnoise-media";
import { PhoneMediaError } from "../errors";
import { encodeFrameRequests, readFrameBatch } from "./frameBatch";
import { fromLibraryPath } from "./libraryPath";

function stopIfCancelled(path: string, signal?: CancelSignal): void {
  if (signal?.aborted) throw new PhoneMediaError(`reading ${path} was cancelled`);
}

const CODECS: Record<string, string> = { "video/avc": "h264", "video/hevc": "hevc", "video/mp4v-es": "mpeg4", "video/mjpeg": "mjpeg", "video/x-vnd.on2.vp9": "vp9", "video/av01": "av1" };

/** No FPV DVR recorded before this; earlier dates come from a clock that was never set (as in @fpvnoise/ffmpeg). */
const EARLIEST_RECORDING_MS = Date.UTC(1995, 0, 1);

/** LNK-06: Android's `20180810T215825.000Z` as ISO 8601, when it is a real date. */
function recordedAt(date: string | null): { recordedAt?: string } {
  const m = date?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/);
  if (!m) return {};
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  return ms >= EARLIEST_RECORDING_MS ? { recordedAt: new Date(ms).toISOString() } : {};
}

export function toMediaInfo(p: NativeProbe): MediaInfo {
  return {
    durationMs: p.durationMs,
    frameDurationMs: p.frameDurationMs,
    width: p.width,
    height: p.height,
    fps: p.fps,
    codec: CODECS[p.mime] ?? p.mime.replace(/^video\//, ""),
    container: p.containerMime?.replace(/^video\//, "") ?? "unknown",
    ...recordedAt(p.date),
  };
}

export function createFrameSource(): FrameSource {
  async function framesAt(path: string, requests: readonly FrameRequest[], signal?: CancelSignal): Promise<RgbFrame[][]> {
    stopIfCancelled(path, signal);
    const buffer = await FpvnoiseMedia.framesAt(fromLibraryPath(path), encodeFrameRequests(requests));
    stopIfCancelled(path, signal);
    return readFrameBatch(buffer, requests.length);
  }
  return {
    async probe(path, signal) {
      stopIfCancelled(path, signal);
      return toMediaInfo(await FpvnoiseMedia.probe(fromLibraryPath(path)));
    },
    async frames(path, request, signal) {
      const [frames] = await framesAt(path, [request], signal);
      if (!frames) throw new PhoneMediaError(`no frame at ${request.timeMs} ms in ${path}`);
      return frames;
    },
    framesAt,
    async keyframes(path, fromMs, toMs, signal) {
      stopIfCancelled(path, signal);
      return FpvnoiseMedia.keyframes(fromLibraryPath(path), fromMs, toMs);
    },
  };
}
