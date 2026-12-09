/**
 * The minimal review page of spec 09 ("Review", phase 2): every sample's thumbnail with its label.
 * Tap a tile to cycle its label, or approve a video's frames as they are; edits and approvals are
 * kept in the browser and exported as JSON for `apply-review`. One self-contained file that opens from disk, no network.
 */
import type { FrameLabel } from "@fpvnoise/core";

export interface ReviewTile {
  readonly id: string;
  readonly video: string;
  readonly timeMs: number;
  readonly label: FrameLabel;
  readonly prelabel: FrameLabel;
  readonly reason: string;
  readonly pNoise: number;
  readonly thumb: string;
  readonly frame: string;
  /** Already reviewed in an earlier pass. */
  readonly reviewed: boolean;
}

/** JSON inside a <script> must not contain "</": it would end the script early. */
const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

export function reviewPage(datasetName: string, tiles: readonly ReviewTile[]): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review: ${datasetName.replace(/[<&]/g, "")}</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f6f4; --fg: #1d1d1b; --muted: #6b6b66; --card: #fff; --line: #deded8;
    --clean: #2f7d4f; --noise: #b3362f; --blank: #5d5d66; --breakup: #a66a00; }
  @media (prefers-color-scheme: dark) { :root { --bg: #151514; --fg: #ececea; --muted: #a0a09a; --card: #20201f; --line: #34342f;
    --clean: #5cbf85; --noise: #f07a72; --blank: #a8a8b3; --breakup: #e0a540; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.4 system-ui, sans-serif; background: var(--bg); color: var(--fg); }
  header { position: sticky; top: 0; z-index: 1; background: var(--bg); border-bottom: 1px solid var(--line); padding: 10px 12px; }
  h1 { font-size: 17px; margin: 0 0 6px; }
  .bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  button { font: inherit; min-height: 36px; padding: 4px 12px; border-radius: 18px; border: 1px solid var(--line); background: var(--card); color: var(--fg); cursor: pointer; }
  button[aria-pressed="true"] { background: var(--fg); color: var(--bg); border-color: var(--fg); }
  #export { margin-left: auto; }
  .hint { color: var(--muted); font-size: 13px; margin: 6px 0 0; }
  main { padding: 12px; }
  h2 { font-size: 14px; font-weight: 600; margin: 18px 0 8px; color: var(--muted); overflow-wrap: anywhere; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .tile { position: relative; padding: 0; border: 3px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--card); min-height: 0; text-align: left; }
  .tile img { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: #000; }
  .tile .meta { display: flex; justify-content: space-between; gap: 4px; padding: 4px 6px; font-size: 13px; }
  .tile .label { font-weight: 700; }
  .tile .time { color: var(--muted); font-variant-numeric: tabular-nums; }
  .tile.changed::after { content: "edited"; position: absolute; top: 4px; right: 4px; font-size: 11px; padding: 1px 6px; border-radius: 9px; background: var(--fg); color: var(--bg); }
  .tile.approved::after { content: "✓ ok"; position: absolute; top: 4px; right: 4px; font-size: 11px; padding: 1px 6px; border-radius: 9px; background: var(--clean); color: var(--bg); }
  .video { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 18px 0 8px; }
  .video h2 { margin: 0; }
  .tile a { position: absolute; top: 4px; left: 4px; font-size: 11px; padding: 1px 6px; border-radius: 9px; background: rgba(0,0,0,.6); color: #fff; text-decoration: none; }
  ${(["clean", "noise", "blank", "breakup"] as const).map((l) => `.tile[data-label="${l}"] { border-color: var(--${l}); } .tile[data-label="${l}"] .label { color: var(--${l}); }`).join("\n  ")}
</style>
</head>
<body>
<header>
  <h1>Review: <span id="name"></span></h1>
  <div class="bar" id="filters"></div>
  <p class="hint">Tap a frame to change its label: clean → noise → blank → breakup. "full" opens the 480 px frame. When a video's frames are right, press "Approve" so they count as checked. Edits and approvals stay in this browser until you export them.</p>
</header>
<main id="videos"></main>
<script>
const NAME = ${scriptJson(datasetName)};
const TILES = ${scriptJson(tiles)};
const ORDER = ["clean", "noise", "blank", "breakup"];
const KEY = "fpvnoise-review:" + NAME;
const edits = JSON.parse(localStorage.getItem(KEY) || "{}");
const approved = new Set(JSON.parse(localStorage.getItem(KEY + ":approved") || "[]"));
const saveApproved = () => localStorage.setItem(KEY + ":approved", JSON.stringify([...approved]));
let filter = "to review";
const isReviewed = (t) => t.reviewed || approved.has(t.id) || t.id in edits;

const labelOf = (t) => edits[t.id] || t.label;
const timeText = (ms) => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const matches = (t) => filter === "all" || (filter === "to review" ? !isReviewed(t) : filter === "edited" ? t.id in edits : filter === "unsure" ? t.reason === "unsure" : labelOf(t) === filter);
const approve = (tiles, on) => { for (const t of tiles) { if (on) approved.add(t.id); else approved.delete(t.id); } saveApproved(); render(); };

document.getElementById("name").textContent = NAME;

function renderFilters() {
  const bar = document.getElementById("filters");
  bar.replaceChildren();
  for (const f of ["to review", "all", ...ORDER, "unsure", "edited"]) {
    const n = f === "all" ? TILES.length : TILES.filter((t) => { const keep = filter; filter = f; const m = matches(t); filter = keep; return m; }).length;
    const b = document.createElement("button");
    b.textContent = f + " " + n;
    b.setAttribute("aria-pressed", String(filter === f));
    b.onclick = () => { filter = f; render(); };
    bar.append(b);
  }
  const shown = TILES.filter(matches).filter((t) => !isReviewed(t));
  if (shown.length) {
    const all = document.createElement("button");
    all.textContent = "Approve " + shown.length + " shown";
    all.onclick = () => approve(shown, true);
    bar.append(all);
  }
  const ex = document.createElement("button");
  ex.id = "export";
  ex.textContent = "Export " + Object.keys(edits).length + " edits, " + approved.size + " approvals";
  ex.onclick = () => {
    const blob = new Blob([JSON.stringify({ dataset: NAME, labels: edits, approved: [...approved] }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "corrections.json";
    a.click();
  };
  bar.append(ex);
}

function paintTile(el, t) {
  const label = labelOf(t);
  el.dataset.label = label;
  el.classList.toggle("changed", t.id in edits);
  el.classList.toggle("approved", !(t.id in edits) && (t.reviewed || approved.has(t.id)));
  el.querySelector(".label").textContent = label;
  el.setAttribute("aria-label", t.video + " at " + timeText(t.timeMs) + ": " + label + ". Tap to change.");
}

function render() {
  renderFilters();
  const main = document.getElementById("videos");
  main.replaceChildren();
  const byVideo = new Map();
  for (const t of TILES.filter(matches)) byVideo.set(t.video, [...(byVideo.get(t.video) || []), t]);
  for (const [video, tiles] of byVideo) {
    const head = document.createElement("div");
    head.className = "video";
    const h = document.createElement("h2");
    h.textContent = video;
    const ok = document.createElement("button");
    // tiles stay on screen while being edited; only the counts change until the next full render
    const paintHead = () => {
      const open = tiles.filter((t) => !isReviewed(t));
      ok.textContent = open.length ? "Approve " + open.length : "Approved ✓";
      ok.setAttribute("aria-pressed", String(!open.length));
      ok.onclick = () => (open.length ? approve(open, true) : approve(tiles.filter((t) => approved.has(t.id)), false));
    };
    paintHead();
    head.append(h, ok);
    const grid = document.createElement("div");
    grid.className = "grid";
    for (const t of tiles) {
      const el = document.createElement("button");
      el.className = "tile";
      el.innerHTML = '<img loading="lazy" alt=""><a target="_blank">full</a><span class="meta"><span class="label"></span><span class="time"></span></span>';
      el.querySelector("img").src = t.thumb;
      const link = el.querySelector("a");
      link.href = t.frame;
      link.onclick = (e) => e.stopPropagation();
      el.querySelector(".time").textContent = timeText(t.timeMs) + (t.reason === "unsure" ? " ?" : "");
      el.title = "pre-label " + t.prelabel + ", pNoise " + t.pNoise.toFixed(2);
      el.onclick = () => {
        const next = ORDER[(ORDER.indexOf(labelOf(t)) + 1) % ORDER.length];
        if (next === t.label) delete edits[t.id]; else edits[t.id] = next;
        localStorage.setItem(KEY, JSON.stringify(edits));
        paintTile(el, t);
        paintHead();
        renderFilters();
      };
      paintTile(el, t);
      grid.append(el);
    }
    main.append(head, grid);
  }
}
render();
</script>
</body>
</html>
`;
}

const LABELS: readonly FrameLabel[] = ["clean", "noise", "blank", "breakup"];

/**
 * The labels and approvals in a corrections file exported from a review page. Sample ids can repeat across
 * datasets built from the same archive, so corrections from another dataset are refused unless
 * `allowOtherDataset` says they were meant for this one.
 */
export function parseCorrections(
  text: string,
  datasetName: string,
  options: { allowOtherDataset?: boolean } = {},
): { labels: Record<string, FrameLabel>; approved: string[] } {
  const { dataset, labels, approved } = JSON.parse(text) as {
    dataset?: unknown;
    labels?: Record<string, unknown>;
    approved?: unknown[];
  };
  if (dataset !== datasetName && !options.allowOtherDataset) {
    throw new Error(
      `these corrections were exported from "${String(dataset)}", not "${datasetName}"; ` +
        "pass --allow-other-dataset if they are meant for this one",
    );
  }
  const result: Record<string, FrameLabel> = {};
  for (const [id, label] of Object.entries(labels ?? {})) {
    if (!LABELS.includes(label as FrameLabel)) throw new Error(`${id}: unknown label "${String(label)}"`);
    result[id] = label as FrameLabel;
  }
  return { labels: result, approved: (approved ?? []).map(String) };
}
