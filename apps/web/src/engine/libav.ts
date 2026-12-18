/**
 * Our LGPL libav.js build (tools/libav-build) as the web's FFmpeg: it runs the desktop's ffprobe and
 * ffmpeg arguments (`@fpvnoise/ffmpeg/recipes`) and reads packets for the browser's decoders. Videos
 * are read from their File in blocks, so size is not limited by wasm memory. Runs in Node too
 * (libav.test.ts), so it imports nothing from the DOM.
 */
import type { CancelSignal, FrameSource, RgbFrame } from "@fpvnoise/core";
import { createFrameSourceOn, FfmpegError, lastFrameWindowStartMs, parseProbe, probeArgs, type DecodeInput, type Probed } from "@fpvnoise/ffmpeg/recipes";

/** The part of libav.js's API this module uses (its full types are in .cache/libav/libav.types.d.ts). */
export interface LibavInstance {
  mkreadaheadfile(name: string, file: Blob): Promise<void>;
  unlinkreadaheadfile(name: string): Promise<void>;
  mkwriterdev(name: string, mode?: number): Promise<void>;
  writeFile(name: string, data: Uint8Array | string): Promise<unknown>;
  readFile(name: string): Promise<Uint8Array>;
  unlink(name: string): Promise<void>;
  ffprobe(...args: string[]): Promise<number>;
  ffmpeg(...args: string[]): Promise<number>;
  onwrite?: ((name: string, position: number, data: Uint8Array | Int8Array) => void) | undefined;
  ff_init_demuxer_file(name: string): Promise<[number, LibavStream[]]>;
  ff_copyout_codecpar(codecpar: number): Promise<{ extradata?: Uint8Array; width?: number; height?: number }>;
  ff_read_frame_multi(ctx: number, pkt: number, opts?: { limit?: number }): Promise<[number, Record<number, LibavPacket[]>]>;
  avformat_seek_file(ctx: number, stream: number, minLo: number, minHi: number, tsLo: number, tsHi: number, maxLo: number, maxHi: number, flags: number): Promise<number>;
  avformat_close_input_js(ctx: number): Promise<void>;
  av_packet_alloc(): Promise<number>;
  av_packet_free_js(pkt: number): Promise<void>;
  AVMEDIA_TYPE_VIDEO: number;
  AVERROR_EOF: number;
  EAGAIN: number;
}

interface LibavStream {
  index: number;
  codecpar: number;
  codec_type: number;
  time_base_num: number;
  time_base_den: number;
}

interface LibavPacket {
  data: Uint8Array;
  pts?: number;
  ptshi?: number;
  dts?: number;
  dtshi?: number;
  flags?: number;
}

/** One video packet, timed as FFmpeg times its frame (ms from the video's start). */
export interface VideoPacket {
  data: Uint8Array;
  key: boolean;
  timeMs: number;
  /** Microseconds from the container's zero: VideoDecoder timestamps. */
  timestampUs: number;
}

/** What a decoder needs to know about a video's stream. */
export interface VideoStream {
  /** ffprobe's codec name: "h264", "hevc", "mjpeg", … */
  codec: string;
  extradata: Uint8Array | undefined;
  width: number;
  height: number;
}

/** Decodes packets (starting on a keyframe) and returns up to `frames` frames at or after `fromMs`, RGB24 at `height`. */
export type PacketDecoder = (uri: string, stream: VideoStream, packets: readonly VideoPacket[], fromMs: number, frames: number, height: number, signal?: CancelSignal) => Promise<RgbFrame[]>;

export interface LibavMedia {
  /** The core's FrameSource: the desktop's rules (`createFrameSourceOn`), libav.js for ffprobe and packets, `decoder` for pixels. */
  source: FrameSource;
  stream(uri: string): Promise<VideoStream>;
  /** The video packets from the keyframe at or before `fromMs` until `frames` frames past it are covered, or the end. */
  packets(uri: string, fromMs: number, frames: number): Promise<{ packets: VideoPacket[]; atEnd: boolean }>;
  /** Runs libav.js's ffmpeg CLI; every name the arguments use is in `files`. */
  ffmpeg(args: string[], files: FfmpegFiles): Promise<void>;
  /** ffprobe's standard output for `args`, whose last argument is a video in the library. */
  ffprobe(args: string[], uri: string): Promise<string>;
  /** ffprobe's standard output for `args` on `blob`, a file that is not in the library (a written one), mounted as `name`. */
  ffprobeBlob(args: string[], name: string, blob: Blob): Promise<string>;
}

/** What an ffmpeg run reads and writes, by the names its arguments use. */
export interface FfmpegFiles {
  inputs: ReadonlyMap<string, Blob>;
  /** Small text inputs, such as a concat list. */
  texts?: ReadonlyMap<string, string>;
  /** The output, handed over as FFmpeg writes it, positioned writes included (MP4 seeks back). */
  output: { name: string; write(position: number, data: Uint8Array<ArrayBuffer>): void };
}

/** Packets past the wanted frames, so B-frames that show earlier than they decode are in hand. */
const REORDER_SLACK = 4;
/** Demuxers kept open (one per video being scanned). */
const OPEN_DEMUXERS = 4;
const NOPTS_HI = -2147483648;

export function createLibavMedia(libav: LibavInstance, open: (uri: string) => Promise<Blob>, decoder?: PacketDecoder): LibavMedia {
  // libav.js runs one call at a time; a CLI run or a block read must not interleave with another
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  const mounted = new Map<string, Promise<string>>();
  let mountCount = 0;
  /** The libav.js file name of `uri`, mounting it on first use. Caller holds the lock. */
  const mountedName = (uri: string): Promise<string> => {
    let name = mounted.get(uri);
    if (!name) {
      const ext = /\.[A-Za-z0-9]{1,5}$/.exec(uri)?.[0] ?? "";
      const fileName = `v${++mountCount}${ext.toLowerCase()}`;
      name = open(uri).then(async (blob) => {
        await libav.mkreadaheadfile(fileName, blob);
        return fileName;
      });
      mounted.set(uri, name);
      name.catch(() => mounted.delete(uri));
    }
    return name;
  };

  const runProbe = async (args: string[], name: string): Promise<string> => {
    const out = "ffprobe-out.txt";
    const code = await libav.ffprobe(...args.slice(0, -1), "-o", out, name);
    try {
      if (code !== 0) throw new FfmpegError(`ffprobe failed (exit ${code})`);
      return new TextDecoder().decode(await libav.readFile(out));
    } finally {
      await libav.unlink(out).catch(() => undefined);
    }
  };

  const ffprobe = (args: string[], uri: string): Promise<string> =>
    exclusive(async () => {
      try {
        return await runProbe(args, await mountedName(uri));
      } catch (e) {
        const message = (e as Error).message;
        throw new FfmpegError(message.startsWith(uri) ? message : `${uri}: ${message}`);
      }
    });

  const probes = new Map<string, Promise<Probed>>();
  const probe = (uri: string): Promise<Probed> => {
    let p = probes.get(uri);
    if (!p) {
      p = ffprobe(probeArgs(uri), uri).then((json) => parseProbe(json, uri));
      probes.set(uri, p);
      p.catch(() => probes.delete(uri));
    }
    return p;
  };

  interface Demuxer {
    ctx: number;
    pkt: number;
    video: LibavStream;
    stream: VideoStream;
  }
  const demuxers = new Map<string, Promise<Demuxer>>();
  /** Caller holds the lock and has probed `uri` (probing takes the lock). */
  const demuxer = async (uri: string, media: Probed["media"]): Promise<Demuxer> => {
    let d = demuxers.get(uri);
    if (d) {
      // most recently used last
      demuxers.delete(uri);
      demuxers.set(uri, d);
      return d;
    }
    while (demuxers.size >= OPEN_DEMUXERS) {
      const [oldest, closing] = demuxers.entries().next().value as [string, Promise<Demuxer>];
      demuxers.delete(oldest);
      const c = await closing.catch(() => null);
      if (c) {
        await libav.av_packet_free_js(c.pkt);
        await libav.avformat_close_input_js(c.ctx);
      }
    }
    d = (async () => {
      const [ctx, streams] = await libav.ff_init_demuxer_file(await mountedName(uri));
      const video = streams.find((s) => s.codec_type === libav.AVMEDIA_TYPE_VIDEO);
      if (!video) {
        await libav.avformat_close_input_js(ctx);
        throw new FfmpegError(`${uri} has no video stream`);
      }
      const par = await libav.ff_copyout_codecpar(video.codecpar);
      return {
        ctx,
        pkt: await libav.av_packet_alloc(),
        video,
        stream: { codec: media.codec, extradata: par.extradata, width: par.width ?? media.width, height: par.height ?? media.height },
      };
    })();
    demuxers.set(uri, d);
    d.catch(() => demuxers.delete(uri));
    return d;
  };

  const packets = async (uri: string, fromMs: number, frames: number): Promise<{ packets: VideoPacket[]; atEnd: boolean }> => {
    const { startMs, media } = await probe(uri);
    return exclusive(async () => {
      const d = await demuxer(uri, media);
      // as FFmpeg's input -ss: the keyframe at or before the time, in AV_TIME_BASE across streams
      const [tsLo, tsHi] = split((fromMs + startMs) * 1000);
      await libav.avformat_seek_file(d.ctx, -1, 0, NOPTS_HI, tsLo, tsHi, tsLo, tsHi, 0);
      const slack = d.stream.codec === "mjpeg" ? 0 : REORDER_SLACK;
      const num = d.video.time_base_num;
      const den = d.video.time_base_den;
      const out: VideoPacket[] = [];
      let atEnd = false;
      for (;;) {
        const [res, byStream] = await libav.ff_read_frame_multi(d.ctx, d.pkt, { limit: 1 << 20 });
        for (const p of byStream[d.video.index] ?? []) {
          const ts = joined(p.pts, p.ptshi) ?? joined(p.dts, p.dtshi);
          if (ts === null) continue;
          const key = ((p.flags ?? 0) & 1) !== 0;
          if (out.length === 0 && !key) continue; // a decoder starts on a keyframe
          const seconds = (ts * num) / den;
          // as FFmpeg prints a frame's time (microseconds), then to ms: the desktop reads it that way
          out.push({ data: p.data, key, timeMs: Math.round(Number(seconds.toFixed(6)) * 1000) - startMs, timestampUs: Math.round(seconds * 1e6) });
        }
        if (res === libav.AVERROR_EOF) {
          atEnd = true;
          break;
        }
        if (res < 0 && res !== -libav.EAGAIN) throw new FfmpegError(`${uri}: reading packets failed (${res})`);
        if (out.filter((p) => p.timeMs >= fromMs).length >= frames + slack) break;
      }
      return { packets: out, atEnd };
    });
  };

  const stream = async (uri: string): Promise<VideoStream> => {
    const { media } = await probe(uri); // outside the lock: probing takes it too
    return exclusive(async () => (await demuxer(uri, media)).stream);
  };

  const decode = async (uri: string, inputs: readonly DecodeInput[], height: number, _startMs: number, signal?: CancelSignal): Promise<RgbFrame[][]> => {
    if (!decoder) throw new FfmpegError("no decoder: frames cannot be read here");
    const results: RgbFrame[][] = [];
    for (const input of inputs) {
      if (signal?.aborted) throw new FfmpegError(`reading ${uri} was cancelled`);
      const read = await packets(uri, input.fromMs, input.frames);
      results.push(await decoder(uri, await stream(uri), read.packets, input.fromMs, input.frames, height, signal));
    }
    return results;
  };

  // from the demuxer, not an ffprobe run: in the browser, an ffprobe run after the scan's packet
  // reads sometimes printed nothing, and the end of a video whose sound runs on had no frame.
  // Packet times are already from the start, rounded as the decoder's frame times are.
  const lastPacketMs = async (uri: string, media: Probed["media"]): Promise<number | null> => {
    const read = await packets(uri, lastFrameWindowStartMs(media), Number.POSITIVE_INFINITY);
    return read.packets.length === 0 ? null : Math.max(...read.packets.map((p) => p.timeMs));
  };

  const ffmpeg = (args: string[], files: FfmpegFiles): Promise<void> =>
    exclusive(async () => {
      try {
        // inside the try: a mount that fails must not leave the ones before it mounted
        for (const [name, blob] of files.inputs) await libav.mkreadaheadfile(name, blob);
        for (const [name, text] of files.texts ?? []) await libav.writeFile(name, text);
        await libav.mkwriterdev(files.output.name);
        libav.onwrite = (name, position, data) => {
          if (name.replace(/^\//, "") === files.output.name) files.output.write(position, new Uint8Array(data)); // a copy: libav.js reuses its buffer
        };
        const code = await libav.ffmpeg(...args);
        if (code !== 0) throw new FfmpegError(`ffmpeg failed (exit ${code})`);
      } finally {
        libav.onwrite = undefined;
        await libav.unlink(files.output.name).catch(() => undefined);
        for (const name of files.texts?.keys() ?? []) await libav.unlink(name).catch(() => undefined);
        for (const name of files.inputs.keys()) await libav.unlinkreadaheadfile(name).catch(() => undefined);
      }
    });

  const ffprobeBlob = (args: string[], name: string, blob: Blob): Promise<string> =>
    exclusive(async () => {
      await libav.mkreadaheadfile(name, blob);
      try {
        return await runProbe(args, name);
      } finally {
        await libav.unlinkreadaheadfile(name).catch(() => undefined);
      }
    });

  return {
    source: createFrameSourceOn({ ffprobe: (args, uri) => ffprobe(args, uri), decode, lastPacketMs: (uri, media) => lastPacketMs(uri, media) }),
    stream,
    packets,
    ffmpeg,
    ffprobe,
    ffprobeBlob,
  };
}

/** A 64-bit integer as libav.js's (low, high) 32-bit halves. */
function split(value: number): [number, number] {
  const hi = Math.floor(value / 2 ** 32);
  return [value - hi * 2 ** 32, hi];
}

function joined(lo: number | undefined, hi: number | undefined): number | null {
  if (lo === undefined) return null;
  if (hi === NOPTS_HI && lo === 0) return null;
  return (hi ?? 0) * 2 ** 32 + (lo >>> 0);
}
