import { describe, expect, it } from "vitest";
import { bitrateMbps, filterVideos } from "./list.js";

const v = (name: string) => ({ name, path: `D:/dvr/${name}` });

describe("library list", () => {
  it("LIB-07: filters by any part of the name, ignoring case and spaces around it", () => {
    const videos = [v("PICT0318.mp4"), v("PICT0319.mp4"), v("ORQA0009.MP4")];
    expect(filterVideos(videos, " pict03 ").map((x) => x.name)).toEqual(["PICT0318.mp4", "PICT0319.mp4"]);
    expect(filterVideos(videos, "orqa").map((x) => x.name)).toEqual(["ORQA0009.MP4"]);
    expect(filterVideos(videos, "")).toBe(videos);
    expect(filterVideos(videos, "nothing")).toEqual([]);
  });

  it("bitrate is the whole file's average, in Mbit/s; unknown without a duration", () => {
    expect(bitrateMbps(422_095_044, 600_041)).toBeCloseTo(5.63, 2);
    expect(bitrateMbps(60_551_546, 20_000)).toBeCloseTo(24.2, 1);
    expect(bitrateMbps(1_000, 0)).toBeUndefined();
  });
});
