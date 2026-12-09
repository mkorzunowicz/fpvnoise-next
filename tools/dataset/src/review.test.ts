import { describe, expect, it } from "vitest";
import { parseCorrections } from "./review.js";

const exported = (dataset: string, labels: Record<string, string>, approved?: string[]) =>
  JSON.stringify({ dataset, labels, ...(approved ? { approved } : {}) });

describe("parseCorrections", () => {
  it("returns the labels exported from this dataset's review page", () => {
    expect(parseCorrections(exported("v0", { "a@1": "noise" }), "v0")).toEqual({ labels: { "a@1": "noise" }, approved: [] });
  });

  it("returns the samples approved as they are", () => {
    expect(parseCorrections(exported("v0", {}, ["a@1", "a@2"]), "v0")).toEqual({ labels: {}, approved: ["a@1", "a@2"] });
  });

  it("refuses corrections exported from another dataset", () => {
    expect(() => parseCorrections(exported("smoke", { "a@1": "noise" }), "v0")).toThrow(/exported from "smoke".*"v0"/);
  });

  it("accepts another dataset's corrections when asked to", () => {
    expect(parseCorrections(exported("smoke", { "a@1": "noise" }), "v0", { allowOtherDataset: true }).labels).toEqual({ "a@1": "noise" });
  });

  it("refuses labels the detector does not know", () => {
    expect(() => parseCorrections(exported("v0", { "a@1": "static" }), "v0")).toThrow(/a@1.*"static"/);
  });
});
