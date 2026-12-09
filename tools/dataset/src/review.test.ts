import { describe, expect, it } from "vitest";
import { parseCorrections } from "./review.js";

const exported = (dataset: string, labels: Record<string, string>) => JSON.stringify({ dataset, labels });

describe("parseCorrections", () => {
  it("returns the labels exported from this dataset's review page", () => {
    expect(parseCorrections(exported("v0", { "a@1": "noise" }), "v0")).toEqual({ "a@1": "noise" });
  });

  it("refuses corrections exported from another dataset", () => {
    expect(() => parseCorrections(exported("smoke", { "a@1": "noise" }), "v0")).toThrow(/exported from "smoke".*"v0"/);
  });

  it("accepts another dataset's corrections when asked to", () => {
    expect(parseCorrections(exported("smoke", { "a@1": "noise" }), "v0", { allowOtherDataset: true })).toEqual({ "a@1": "noise" });
  });

  it("refuses labels the detector does not know", () => {
    expect(() => parseCorrections(exported("v0", { "a@1": "static" }), "v0")).toThrow(/a@1.*"static"/);
  });
});
