/**
 * Every React effect has a block body. An expression body returns its value, and React calls a
 * returned function as the cleanup: `useEffect(() => el.scrollIntoView())` returned a Promise in
 * Electron's Chromium and threw "destroy_ is not a function" on re-render, with typecheck green.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const roots = ["packages/app-ui/src", "apps/desktop/src", "apps/web/src", "apps/mobile/src"];

function tsxFiles(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => (e.isDirectory() ? (e.name === "node_modules" ? [] : tsxFiles(path.join(dir, e.name))) : e.name.endsWith(".tsx") ? [path.join(dir, e.name)] : []));
}

it("every useEffect and useLayoutEffect callback has a block body", () => {
  const arrowEffect = /use(?:Layout)?Effect\(\s*(?:async\s*)?\(\)\s*=>(?!\s*\{)/g;
  const found = roots.flatMap((root) =>
    tsxFiles(path.join(repo, root)).flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return [...text.matchAll(arrowEffect)].map((m) => `${path.relative(repo, file)}:${text.slice(0, m.index).split("\n").length}`);
    }),
  );
  expect(found).toEqual([]);
});
