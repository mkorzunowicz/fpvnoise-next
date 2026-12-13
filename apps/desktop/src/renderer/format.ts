import { LINK_SIMILARITY, type JoinCheck } from "@fpvnoise/core";

/** 3:42.200 or 1:02:03.004; times are integer milliseconds everywhere else. */
export function clock(ms: number, withMs = true): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const rest = withMs ? `.${String(total % 1000).padStart(3, "0")}` : "";
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${rest}` : `${m}:${String(s).padStart(2, "0")}${rest}`;
}

/** The last part of a path, either separator. */
export const fileName = (p: string): string => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);

/** LNK-06: why a join should be checked, in words. */
export function joinCheckText(check: JoinCheck): string {
  switch (check.kind) {
    case "recordedApart":
      return `the frames match, but the videos were recorded ${clock(check.gapMs, false)} apart`;
    case "datesOnly":
      return `frames ${check.similarity.toFixed(2)} alike (${LINK_SIMILARITY} needed); only the file dates follow on`;
    default: {
      const never: never = check;
      return never;
    }
  }
}
