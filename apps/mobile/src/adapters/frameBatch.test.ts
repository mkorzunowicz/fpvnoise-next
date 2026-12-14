import { describe, expect, it } from "vitest";
import { encodeFrameRequests, readFrameBatch } from "./frameBatch";

/** What FpvnoiseMediaModule.framesAt writes: per request an int32 count, per frame f64 time, i32 width, i32 height, RGB bytes. */
function batch(requests: { timeMs: number; width: number; height: number; fill: number }[][]): ArrayBuffer {
  const size = requests.reduce((n, frames) => n + 4 + frames.reduce((m, f) => m + 16 + f.width * f.height * 3, 0), 0);
  const buf = new ArrayBuffer(size);
  const view = new DataView(buf);
  let o = 0;
  for (const frames of requests) {
    view.setInt32(o, frames.length, true);
    o += 4;
    for (const f of frames) {
      view.setFloat64(o, f.timeMs, true);
      view.setInt32(o + 8, f.width, true);
      view.setInt32(o + 12, f.height, true);
      o += 16;
      new Uint8Array(buf, o, f.width * f.height * 3).fill(f.fill);
      o += f.width * f.height * 3;
    }
  }
  return buf;
}

describe("the native frame batch", () => {
  it("DET-02: gives each request its frames with their real times and pixels", () => {
    const frames = readFrameBatch(
      batch([
        [{ timeMs: 1001, width: 4, height: 2, fill: 7 }, { timeMs: 1034, width: 4, height: 2, fill: 9 }],
        [{ timeMs: 5000, width: 4, height: 2, fill: 3 }],
      ]),
      2,
    );
    expect(frames.map((r) => r.map((f) => [f.timeMs, f.width, f.height, f.data.length, f.data[0]]))).toEqual([
      [[1001, 4, 2, 24, 7], [1034, 4, 2, 24, 9]],
      [[5000, 4, 2, 24, 3]],
    ]);
  });

  it("rejects a batch with a different number of requests", () => {
    expect(() => readFrameBatch(batch([[]]), 2)).toThrow(/1 results for 2 requests/);
  });

  it("DET-01: sends each request as three plain numbers: time, height, count", () => {
    expect(encodeFrameRequests([{ timeMs: 5000, height: 480, count: 2 }, { timeMs: 10_000, height: 240, count: 1 }])).toEqual([5000, 480, 2, 10_000, 240, 1]);
  });
});
