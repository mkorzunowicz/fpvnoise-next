/**
 * FFmpeg-backed adapters for Node (CLI, desktop, dataset tools). FFmpeg always runs as a separate
 * process with an argument array (ADR 0004, docs/agents/media.md). Spec: 10-platform-adapters.
 */
import path from "node:path";
import type { CancelSignal, FrameSource, RgbFrame } from "@fpvnoise/core";
import { createFrameSourceOn, type DecodeInput } from "./frames.js";
import { FfmpegError, lastPacketArgs, parseLastPacketMs, seconds } from "./recipes.js";
import { run } from "./run.js";

export { FfmpegError } from "./recipes.js";
export { createCutter } from "./cutter.js";
export { createPreviewer, PREVIEW_HEIGHT, type Previewer, type PreviewOptions } from "./preview.js";

export interface FfmpegTools {
  ffmpeg: string;
  ffprobe: string;
}

/** The ffmpeg and ffprobe executables in `dir`. */
export function ffmpegTools(dir: string): FfmpegTools {
  const exe = process.platform === "win32" ? ".exe" : "";
  return { ffmpeg: path.join(dir, `ffmpeg${exe}`), ffprobe: path.join(dir, `ffprobe${exe}`) };
}

export function createFrameSource(tools: FfmpegTools): FrameSource {
  return createFrameSourceOn({
    ffprobe: async (args, uri, signal) => (await run(tools.ffprobe, args, uri, signal)).stdout.toString("utf8"),
    decode: (uri, inputs, height, startMs, signal) => decode(tools, uri, inputs, height, startMs, signal),
    lastPacketMs: async (uri, media, startMs, signal) =>
      parseLastPacketMs((await run(tools.ffprobe, lastPacketArgs(uri, media, startMs), uri, signal)).stdout.toString("utf8"), startMs),
  });
}

/**
 * Up to `frames` frames FFmpeg decodes from each input's time, per input. Each input is its own
 * seek (-ss before -i seeks fast, then decodes up to the exact frame; -copyts keeps real
 * timestamps) and its own chain, which logs each frame's real time with showinfo; concat then
 * writes the chains out in order. `concat` needs one frame size.
 */
async function decode(tools: FfmpegTools, uri: string, inputs: readonly DecodeInput[], height: number, startMs: number, signal?: CancelSignal): Promise<RgbFrame[][]> {
  const args = ["-hide_banner", "-nostdin", "-loglevel", "info", "-copyts"];
  // an input -ss counts from the container's start already; -copyts keeps the real times, so
  // showinfo's times are counted from zero and startMs comes off below
  for (const input of inputs) args.push("-ss", seconds(input.fromMs), "-i", uri);
  const chains = inputs.map(
    (input, i) => `[${i}:v]trim=end_frame=${input.frames},scale=-2:${height}:flags=area,showinfo,setpts=PTS-STARTPTS[v${i}]`,
  );
  const joined = `${inputs.map((_, i) => `[v${i}]`).join("")}concat=n=${inputs.length}:v=1:a=0[out]`;
  // passthrough: the default constant-rate output drops frames that sit closer than its rate
  // (variable frame rate DVR files), and the frames below are matched to the log by order
  args.push("-filter_complex", `${chains.join(";")};${joined}`, "-map", "[out]", "-fps_mode", "passthrough");
  args.push("-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1");
  const { stdout, stderr } = await run(tools.ffmpeg, args, uri, signal);

  // showinfo of chain i is filter 4i+2 of the graph (trim, scale, showinfo, setpts per chain)
  const infos: Array<Array<{ timeMs: number; width: number; height: number }>> = inputs.map(() => []);
  for (const line of stderr.split(/\r?\n/)) {
    const filter = /Parsed_showinfo_(\d+)/.exec(line)?.[1];
    const time = /pts_time:\s*([-\d.]+)/.exec(line)?.[1];
    const size = /\bs:(\d+)x(\d+)/.exec(line);
    if (filter === undefined || time === undefined) continue;
    infos[(Number(filter) - 2) / 4]?.push({ timeMs: Math.round(Number(time) * 1000) - startMs, width: Number(size?.[1]), height: Number(size?.[2]) });
  }
  const logged = infos.flat().reduce((sum, info) => sum + info.width * info.height * 3, 0);
  if (logged !== stdout.length) throw new FfmpegError(`FFmpeg logged ${logged} bytes of frames but wrote ${stdout.length} for ${uri} at ${inputs.map((r) => r.fromMs).join(", ")} ms`);
  let offset = 0;
  return infos.map((list) =>
    list.map((info) => {
      const bytes = info.width * info.height * 3;
      const frame = { ...info, data: new Uint8Array(stdout.subarray(offset, offset + bytes)) };
      offset += bytes;
      return frame;
    }),
  );
}
