/**
 * Which encoder to use for each codec on this machine (OUT-15). A build lists hardware encoders
 * whether or not the machine has the hardware, so each candidate is tried on a few frames.
 * Only encoders an LGPL build carries (ADR 0004); Kvazaar is left out: it crashed on every input.
 */
import type { CancelSignal, EncodeOptions, VideoCodec } from "@fpvnoise/core";
import type { FfmpegTools } from "./index.js";
import { run } from "./run.js";

/** Hardware first (NVIDIA, Intel, AMD, Windows Media Foundation, Linux VA-API), then software. */
const CANDIDATES: Record<VideoCodec, readonly string[]> = {
  h264: ["h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox", "h264_vaapi", "h264_mf", "libopenh264"],
  hevc: ["hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_videotoolbox", "hevc_vaapi", "hevc_mf"],
  av1: ["av1_nvenc", "av1_qsv", "av1_amf", "av1_vaapi", "libsvtav1"],
};

/** Encoder flags beyond the bitrate, per encoder family. */
function tuning(encoder: string): string[] {
  if (encoder.endsWith("_nvenc")) return ["-preset", "p5", "-rc", "vbr"];
  if (encoder === "libsvtav1") return ["-preset", "8"];
  return [];
}

/** The video encoding flags for one encoder and the user's choice: bitrate with a capped peak. */
export function videoArgs(encoder: string, encode: EncodeOptions): string[] {
  const k = Math.round(encode.videoKbps);
  // SVT-AV1 refuses a peak cap with a target bitrate ("bad parameter"); it gets the target alone
  const peak = encoder === "libsvtav1" ? [] : ["-maxrate", `${Math.round(k * 1.5)}k`, "-bufsize", `${k * 2}k`];
  return ["-c:v", encoder, ...tuning(encoder), "-b:v", `${k}k`, ...peak];
}

/** Limited-range 4:2:0, which every encoder and player takes (DVR MJPEG is full-range 4:2:2); even sizes; never upscaled. */
export function videoFilter(encode: EncodeOptions): string {
  const height = encode.maxHeight ? `trunc(min(${encode.maxHeight}\\,ih)/2)*2` : "trunc(ih/2)*2";
  return `scale=-2:${height}:out_range=tv,format=yuv420p`;
}

export function createEncoderFinder(tools: FfmpegTools): (signal?: CancelSignal) => Promise<Partial<Record<VideoCodec, string>>> {
  let found: Promise<Partial<Record<VideoCodec, string>>> | null = null;

  const works = async (encoder: string, signal?: CancelSignal): Promise<boolean> => {
    try {
      await run(
        tools.ffmpeg,
        [
          "-v", "error", "-nostdin",
          "-f", "lavfi", "-i", "testsrc2=s=320x240:r=30:d=0.3",
          "-frames:v", "5", "-vf", "format=yuv420p",
          ...videoArgs(encoder, { codec: "h264", videoKbps: 1_000 }),
          "-f", "null", "-",
        ],
        `the ${encoder} trial`,
        signal,
      );
      return true;
    } catch (e) {
      if (signal?.aborted) throw e; // a cancelled trial says nothing about the encoder, so nothing is cached
      return false;
    }
  };

  return (signal) => {
    found ??= (async () => {
      const result: Partial<Record<VideoCodec, string>> = {};
      for (const [codec, encoders] of Object.entries(CANDIDATES) as [VideoCodec, readonly string[]][]) {
        for (const encoder of encoders) {
          if (await works(encoder, signal)) {
            result[codec] = encoder;
            break;
          }
        }
      }
      return result;
    })();
    found.catch(() => (found = null));
    return found;
  };
}
