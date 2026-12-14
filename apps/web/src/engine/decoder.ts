/**
 * The browser's decoders behind libav.ts's packets: WebCodecs for H.264 and HEVC, ImageDecoder for
 * MJPEG (WebCodecs has none). Rules from the Chromium spike (docs/agents/media.md): close every
 * VideoFrame as soon as it is handed over, take colour from the stream, convert YUV in our code.
 */
import type { CancelSignal, RgbFrame } from "@fpvnoise/core";
import { FfmpegError } from "@fpvnoise/ffmpeg/recipes";
import { rgbxToRgb, toRgb, type ColorInfo, type YuvImage } from "./color.js";
import { avcCodecString, h264Color, hevcCodecString, isLengthPrefixed, spsFromAnnexB, spsFromAvcC } from "./h264.js";
import type { PacketDecoder, VideoPacket, VideoStream } from "./libav.js";

/** JPEG's YUV is full range BT.601 (JFIF), as FFmpeg's yuvj formats. */
const JPEG_COLOR: ColorInfo = { fullRange: true, matrix: "bt601" };
/** Decoders kept configured (one per video being scanned). */
const KEPT = 4;

export function createBrowserDecoder(): PacketDecoder {
  const decoders = new Map<string, Promise<VideoDecoderFor>>();
  /** Codec strings whose hardware decoder hands over frames we cannot read as YUV: decoded in software. */
  const softwareOnly = new Set<string>();

  const decoderFor = async (uri: string, stream: VideoStream, first: VideoPacket): Promise<VideoDecoderFor> => {
    const known = decoders.get(uri);
    decoders.delete(uri);
    const d = known ? await known.catch(() => null) : null;
    if (known && d && !d.closed) {
      decoders.set(uri, known); // most recently used last
      return d;
    }
    while (decoders.size >= KEPT) {
      const [oldest, old] = decoders.entries().next().value as [string, Promise<VideoDecoderFor>];
      decoders.delete(oldest);
      void old.then((o) => o.close(), () => undefined); // after the decode it may be running
    }
    const made = (async () => {
      const setup = decoderSetup(uri, stream, first);
      // H.264 decoding is bit-exact, so a hardware decoder gives the same pixels as FFmpeg; it also
      // runs beside the other workers' decodes, where software decoders share one service (media.md)
      // HEVC has only hardware decoders, so the browser picks
      if (stream.codec === "hevc") return new VideoDecoderFor(uri, setup, "no-preference");
      const hardware = !softwareOnly.has(setup.config.codec) && (await supported({ ...setup.config, hardwareAcceleration: "prefer-hardware" }));
      return new VideoDecoderFor(uri, setup, hardware ? "prefer-hardware" : "prefer-software");
    })();
    decoders.set(uri, made);
    made.catch(() => decoders.delete(uri));
    return made;
  };

  const decodeVideo = async (uri: string, stream: VideoStream, packets: readonly VideoPacket[], fromMs: number, frames: number, height: number): Promise<RgbFrame[]> => {
    const first = packets[0] as VideoPacket;
    const d = await decoderFor(uri, stream, first);
    try {
      return await d.decode(packets, fromMs, frames, height);
    } catch (e) {
      if (!(e instanceof UnreadableFrames)) throw e;
      // this GPU keeps its frames to itself: decode this codec in software from now on
      softwareOnly.add(e.codec);
      decoders.delete(uri);
      d.close();
      return (await decoderFor(uri, stream, first)).decode(packets, fromMs, frames, height);
    }
  };

  return async (uri, stream, packets, fromMs, frames, height, signal) => {
    if (!packets[0]) return [];
    if (stream.codec === "mjpeg") return decodeJpegs(packets, fromMs, frames, height, signal);
    if (stream.codec === "h264" || stream.codec === "hevc") return decodeVideo(uri, stream, packets, fromMs, frames, height);
    throw new FfmpegError(`${uri}: ${stream.codec} video cannot be decoded in the browser (H.264, HEVC and MJPEG can); the desktop app reads it`);
  };
}

const supported = async (config: VideoDecoderConfig): Promise<boolean> => {
  try {
    return (await VideoDecoder.isConfigSupported(config)).supported === true;
  } catch {
    return false;
  }
};

/** A hardware decoder gave a frame that cannot be read as YUV. */
class UnreadableFrames extends Error {
  constructor(readonly codec: string) {
    super(`${codec}: the hardware decoder's frames cannot be read`);
  }
}

interface DecoderSetup {
  config: VideoDecoderConfig;
  /** From the SPS for H.264; HEVC's comes from the first frame (we do not parse its SPS). */
  color: ColorInfo | null;
}

function decoderSetup(uri: string, stream: VideoStream, first: VideoPacket): DecoderSetup {
  // MP4 carries avcC/hvcC as the description; Annex B streams (AVI, MPEG-TS) carry none
  const description = isLengthPrefixed(stream.extradata) ? stream.extradata : undefined;
  let codec: string;
  let color: ColorInfo | null = null;
  if (stream.codec === "h264") {
    const sps = description ? spsFromAvcC(description) : spsFromAnnexB(first.data);
    if (!sps) throw new FfmpegError(`${uri}: the H.264 stream has no SPS in its first keyframe`);
    codec = avcCodecString(sps);
    color = h264Color(sps);
  } else {
    // Annex B HEVC (MPEG-TS) carries no hvcC; the decoder reads the parameter sets in band
    codec = description ? hevcCodecString(description) : "hev1.1.6.L153.B0";
  }
  return { config: { codec, ...(description ? { description } : {}), codedWidth: stream.width, codedHeight: stream.height, optimizeForLatency: true }, color };
}

async function decodeJpegs(packets: readonly VideoPacket[], fromMs: number, frames: number, height: number, signal?: CancelSignal): Promise<RgbFrame[]> {
  const out: RgbFrame[] = [];
  for (const p of packets) {
    if (p.timeMs < fromMs) continue;
    if (out.length >= frames || signal?.aborted) break;
    const decoder = new ImageDecoder({ type: "image/jpeg", data: p.data });
    try {
      const { image } = await decoder.decode();
      try {
        out.push(await toRgbFrame(image, p.timeMs, JPEG_COLOR, height));
      } finally {
        image.close();
      }
    } finally {
      decoder.close();
    }
  }
  return out;
}

/** One configured VideoDecoder for one video; every call starts on a keyframe and ends with a flush. */
class VideoDecoderFor {
  private readonly decoder: VideoDecoder;
  /** One decode at a time: each sets where the frames go and ends with a flush. */
  private queue: Promise<unknown> = Promise.resolve();
  private color: ColorInfo | null;
  private onFrame: (frame: VideoFrame) => void = (frame) => frame.close();
  private failure: Error | null = null;
  private readonly codec: string;
  /** On hardware, a frame that is not YUV means switching to software, which always gives YUV. */
  private readonly checkYuv: boolean;

  constructor(
    private readonly uri: string,
    setup: DecoderSetup,
    acceleration: HardwareAcceleration,
  ) {
    this.color = setup.color;
    this.codec = setup.config.codec;
    this.checkYuv = acceleration === "prefer-hardware";
    this.decoder = new VideoDecoder({
      output: (frame) => this.onFrame(frame),
      error: (e) => {
        this.failure = new FfmpegError(`${uri}: the browser could not decode the video (${e.message})`);
      },
    });
    try {
      this.decoder.configure({ ...setup.config, hardwareAcceleration: acceleration });
    } catch (e) {
      this.decoder.close();
      throw new FfmpegError(`${uri}: the browser cannot decode this video (${(e as Error).message})`);
    }
  }

  get closed(): boolean {
    return this.decoder.state === "closed";
  }

  /** Closes the decoder once the decodes already asked for are done. */
  close(): void {
    this.queue = this.queue.finally(() => {
      if (!this.closed) this.decoder.close();
    });
  }

  decode(packets: readonly VideoPacket[], fromMs: number, frames: number, height: number): Promise<RgbFrame[]> {
    const run = this.queue.then(
      () => this.decodeNow(packets, fromMs, frames, height),
      () => this.decodeNow(packets, fromMs, frames, height),
    );
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async decodeNow(packets: readonly VideoPacket[], fromMs: number, frames: number, height: number): Promise<RgbFrame[]> {
    if (this.closed) throw this.failure ?? new FfmpegError(`${this.uri}: the decoder was closed`);
    const times = new Map(packets.map((p) => [p.timestampUs, p.timeMs]));
    const converting: Array<Promise<RgbFrame>> = [];
    let unreadable = false;
    // frames come out in presentation order: the first `frames` at or after fromMs are the ones
    this.onFrame = (frame) => {
      if (this.checkYuv && !YUV_FORMATS.has(frame.format ?? "")) {
        unreadable = true;
        frame.close();
        return;
      }
      const timeMs = times.get(frame.timestamp);
      if (timeMs === undefined || timeMs < fromMs || converting.length >= frames) {
        frame.close();
        return;
      }
      this.color ??= colorOf(frame);
      converting.push(toRgbFrame(frame, timeMs, this.color, height).finally(() => frame.close()));
    };
    for (const p of packets) this.decoder.decode(new EncodedVideoChunk({ type: p.key ? "key" : "delta", timestamp: p.timestampUs, data: p.data }));
    try {
      await this.decoder.flush();
    } catch (e) {
      throw this.failure ?? new FfmpegError(`${this.uri}: decoding failed (${(e as Error).message})`);
    } finally {
      this.onFrame = (frame) => frame.close();
    }
    if (unreadable) {
      await Promise.all(converting).then((done) => done, () => undefined);
      throw new UnreadableFrames(this.codec);
    }
    return Promise.all(converting);
  }
}

/** Only for HEVC, whose SPS we do not parse: what the browser read from the stream. */
function colorOf(frame: VideoFrame): ColorInfo {
  return { fullRange: frame.colorSpace.fullRange ?? false, matrix: frame.colorSpace.matrix === "bt709" ? "bt709" : "bt601" };
}

const YUV_FORMATS = new Set(["I420", "I420A", "I422", "I444", "NV12"]);

async function toRgbFrame(frame: VideoFrame, timeMs: number, color: ColorInfo, height: number): Promise<RgbFrame> {
  const { width, height: h } = frame.visibleRect ?? { width: frame.displayWidth, height: frame.displayHeight };
  const format = frame.format;
  if (format && YUV_FORMATS.has(format)) {
    const data = new Uint8Array(frame.allocationSize());
    const layout = await frame.copyTo(data);
    const image: YuvImage = { format: format === "I420A" ? "I420" : (format as YuvImage["format"]), width, height: h, data, layout };
    return { timeMs, ...toRgb(image, color, height) };
  }
  // a frame on the GPU or in a format we do not convert: the browser's own RGB
  const order = format === "BGRX" || format === "BGRA" ? "BGRX" : "RGBX";
  const options: VideoFrameCopyToOptions = format === "RGBX" || format === "RGBA" || format === "BGRX" || format === "BGRA" ? {} : { format: "RGBX" };
  const data = new Uint8Array(frame.allocationSize(options));
  await frame.copyTo(data, options);
  return { timeMs, ...rgbxToRgb(data, width, h, order, height) };
}
