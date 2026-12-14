/** The phone's Cutter. Saving flights on the phone is the next slice (MediaExtractor + MediaMuxer); until then it says so. */
import type { Cutter } from "@fpvnoise/core";

export function createCutter(): Cutter {
  return {
    async write() {
      throw new Error("Saving flights on the phone is not built yet.");
    },
    async encoders() {
      return {};
    },
  };
}
