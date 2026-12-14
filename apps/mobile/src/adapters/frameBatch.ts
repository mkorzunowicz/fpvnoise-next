import type { FrameRequest, RgbFrame } from "@fpvnoise/core";

/**
 * The requests as FpvnoiseMediaModule.framesAt takes them: three numbers each (time in ms, height,
 * count). Plain numbers, because an object argument is read lazily from the module's background
 * queue, which crashes Hermes.
 */
export function encodeFrameRequests(requests: readonly FrameRequest[]): number[] {
  return requests.flatMap((r) => [r.timeMs, r.height, r.count]);
}

/**
 * Reads what FpvnoiseMediaModule.framesAt returns: one buffer for a whole batch, little-endian. Per
 * request an int32 frame count; per frame a float64 time (ms), int32 width, int32 height, then
 * width * height * 3 RGB bytes. The frames are views on the buffer, not copies.
 */
export function readFrameBatch(buffer: ArrayBuffer, requests: number): RgbFrame[][] {
  const view = new DataView(buffer);
  const out: RgbFrame[][] = [];
  let o = 0;
  while (o < buffer.byteLength) {
    const count = view.getInt32(o, true);
    o += 4;
    const frames: RgbFrame[] = [];
    for (let i = 0; i < count; i++) {
      const timeMs = view.getFloat64(o, true);
      const width = view.getInt32(o + 8, true);
      const height = view.getInt32(o + 12, true);
      o += 16;
      frames.push({ timeMs, width, height, data: new Uint8Array(buffer, o, width * height * 3) });
      o += width * height * 3;
    }
    out.push(frames);
  }
  if (out.length !== requests) throw new Error(`the frame source gave ${out.length} results for ${requests} requests`);
  return out;
}
