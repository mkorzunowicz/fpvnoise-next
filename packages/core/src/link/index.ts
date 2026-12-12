/**
 * Linking videos a DVR split (05-linking): which pairs could be one flight across the seam, and
 * how alike the frames either side of it are. Deciding and storing links is the caller's job.
 */
import { lumaOf } from "../classifier/index.js";
import { samePath } from "../library/index.js";
import type { LibraryEntry } from "../model.js";
import type { RgbFrame } from "../ports.js";

/** LNK-04: the last frame of A and the first of B must be at least this alike. */
export const LINK_SIMILARITY = 0.7;

const nameOf = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

/**
 * LNK-01: the names are equal but for one run of digits, and B's number is A's plus one. The run
 * that differs is the one compared (a date earlier in the name does not matter), as a BigInt.
 */
export function isSuccessorName(a: string, b: string): boolean {
  // split with a capture group: odd indexes are digit runs
  const ta = a.split(/(\d+)/);
  const tb = b.split(/(\d+)/);
  if (ta.length !== tb.length) return false;
  let differing = -1;
  for (let i = 0; i < ta.length; i += 1) {
    if (ta[i] === tb[i]) continue;
    if (i % 2 === 0 || differing !== -1) return false;
    differing = i;
  }
  return differing !== -1 && BigInt(tb[differing] as string) === BigInt(ta[differing] as string) + 1n;
}

export interface LinkProposal {
  from: string;
  to: string;
}

/**
 * The links worth confirming with `frameSimilarity` that involve `around`: LNK-01 to LNK-03, and
 * never one that would take a link away from a video already linked (LNK-07).
 */
export function proposeLinks(
  entries: readonly LibraryEntry[],
  around: string,
  options: { bridgeGapMs: number; caseInsensitive: boolean },
): LinkProposal[] {
  const same = (x: string, y: string): boolean => samePath(x, y, { caseInsensitive: options.caseInsensitive });
  const target = entries.find((e) => same(e.path, around));
  if (!target) return [];

  const fits = (a: LibraryEntry, b: LibraryEntry): boolean => {
    if (!isSuccessorName(nameOf(a.path), nameOf(b.path)) || !same(folderOf(a.path), folderOf(b.path))) return false;
    const ma = a.media;
    const mb = b.media;
    if (!ma || !mb || ma.container !== mb.container || ma.codec !== mb.codec || ma.width !== mb.width || ma.height !== mb.height) return false;
    const last = a.timeline?.segments.at(-1);
    const first = b.timeline?.segments[0];
    if (!a.timeline || !last || !first) return false;
    if (last.endMs < a.timeline.durationMs - options.bridgeGapMs || first.startMs > options.bridgeGapMs) return false;
    return a.next === undefined && !entries.some((e) => e.next !== undefined && same(e.next, b.path));
  };

  const proposals: LinkProposal[] = [];
  for (const other of entries) {
    if (other === target) continue;
    if (fits(target, other)) proposals.push({ from: target.path, to: other.path });
    if (fits(other, target)) proposals.push({ from: other.path, to: target.path });
  }
  return proposals;
}

/**
 * LNK-04: normalised cross-correlation of the two frames' luma, -1 to 1. Frames of different sizes,
 * or a flat frame, give 0: no evidence of continuity.
 */
export function frameSimilarity(a: RgbFrame, b: RgbFrame): number {
  if (a.width !== b.width || a.height !== b.height) return 0;
  const la = lumaOf(a);
  const lb = lumaOf(b);
  const n = la.length;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i += 1) {
    sa += la[i] as number;
    sb += lb[i] as number;
  }
  const meanA = sa / n;
  const meanB = sb / n;
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i += 1) {
    const da = (la[i] as number) - meanA;
    const db = (lb[i] as number) - meanB;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  // per-pixel variance below 1e-6 luma levels² is a flat frame
  if (va / n < 1e-6 || vb / n < 1e-6) return 0;
  return cov / Math.sqrt(va * vb);
}
