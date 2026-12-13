/** The timeline's sample strip (TL-08): what each classified frame looks like and says, shared by every UI. */
import { isSuspicious, type ScanVerdict } from "@fpvnoise/core";
import { clock } from "./format.js";

export interface StripMark {
  /** The colour: clean and breakup are kept, noise and blank are cut. */
  kind: "clean" | "breakup" | "cut";
  /** Kept, but nearly cut: the scan looked closer around it (DET-14), and the strip outlines it. */
  nearlyCut: boolean;
  /** The hover text: "2:35.0 · breakup, kept · p(noise) 0.68 · decided by the network". */
  text: string;
}

/** What the strip's colours and outline mean, in the order a legend shows them. */
export const STRIP_LEGEND: ReadonlyArray<{ look: StripMark["kind"] | "nearlyCut"; text: string }> = [
  { look: "clean", text: "Clean (kept)" },
  { look: "breakup", text: "Breakup: interference in flight (kept)" },
  { look: "cut", text: "Noise or blank (cut)" },
  { look: "nearlyCut", text: "Kept, but nearly cut: checked closer" },
];

const KIND: Record<ScanVerdict["label"], StripMark["kind"]> = { clean: "clean", breakup: "breakup", noise: "cut", blank: "cut" };

const DECIDED_BY: Record<ScanVerdict["stage"], string> = {
  features: "stage 1 (frame measurements)",
  cnn: "the network",
};

export function stripMark(verdict: ScanVerdict): StripMark {
  const kind = KIND[verdict.label];
  return {
    kind,
    nearlyCut: isSuspicious(verdict),
    text: `${clock(verdict.timeMs, 1)} · ${verdict.label}, ${kind === "cut" ? "cut" : "kept"} · p(noise) ${verdict.pNoise.toFixed(2)} · decided by ${DECIDED_BY[verdict.stage]}`,
  };
}

/**
 * The mark under a time: the last verdict at or before it (each mark reaches to the next). A
 * nearly-cut mark within `slackMs` wins, since its outline is drawn wider than the mark itself.
 * Verdicts are sorted by time.
 */
export function verdictAt(verdicts: readonly ScanVerdict[], timeMs: number, slackMs = 0): ScanVerdict | undefined {
  let under: ScanVerdict | undefined;
  let near: { verdict: ScanVerdict; distance: number } | undefined;
  verdicts.forEach((v, i) => {
    if (v.timeMs <= timeMs) under = v;
    if (slackMs <= 0 || !isSuspicious(v)) return;
    const end = verdicts[i + 1]?.timeMs ?? v.timeMs;
    const distance = timeMs < v.timeMs ? v.timeMs - timeMs : Math.max(0, timeMs - end);
    if (distance <= slackMs && (!near || distance < near.distance)) near = { verdict: v, distance };
  });
  return near?.verdict ?? under;
}
