import { describe, expect, it } from "vitest";
import { clock, formatBytes, formatSpan } from "./format.js";

describe("OUT-13 report units", () => {
  it("sizes pick the unit by magnitude, with three significant digits", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(900)).toBe("900 B");
    expect(formatBytes(1536)).toBe("1.50 KB");
    expect(formatBytes(12.34 * 1024 ** 2)).toBe("12.3 MB");
    expect(formatBytes(820 * 1024 ** 2)).toBe("820 MB");
    expect(formatBytes(1.4242 * 1024 ** 3)).toBe("1.42 GB");
    expect(formatBytes(-5 * 1024 ** 2)).toBe("-5.00 MB");
  });

  it("spans read as seconds, then minutes, then hours", () => {
    expect(formatSpan(0)).toBe("0 s");
    expect(formatSpan(4_250)).toBe("4.3 s");
    expect(formatSpan(42_000)).toBe("42 s");
    expect(formatSpan(192_400)).toBe("3 min 12 s");
    expect(formatSpan(3_840_000)).toBe("1 h 04 min");
  });
});

describe("clock", () => {
  it("shows minutes and seconds, hours when there are any, and cuts the fraction to the digits asked", () => {
    expect(clock(222_200)).toBe("3:42.200");
    expect(clock(3_723_004)).toBe("1:02:03.004");
    expect(clock(155_000, 1)).toBe("2:35.0");
    expect(clock(155_190, 1)).toBe("2:35.1");
    expect(clock(158_533, 0)).toBe("2:38");
    expect(clock(3_665_000, 1)).toBe("1:01:05.0");
    expect(clock(-5)).toBe("0:00.000");
  });
});
