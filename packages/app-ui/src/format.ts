import { LINK_SIMILARITY, type JoinCheck } from "@fpvnoise/core";
import { clock } from "@fpvnoise/library-store";

/** The last part of a path, either separator. */
export const fileName = (p: string): string => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);

/** LNK-06: why a join should be checked, in words. */
export function joinCheckText(check: JoinCheck): string {
  switch (check.kind) {
    case "recordedApart":
      return `the frames match, but the videos were recorded ${clock(check.gapMs, 0)} apart`;
    case "datesOnly":
      return `frames ${check.similarity.toFixed(2)} alike (${LINK_SIMILARITY} needed); only the file dates follow on`;
    default: {
      const never: never = check;
      return never;
    }
  }
}
