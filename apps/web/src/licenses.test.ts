import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The licences page is static: it must follow the libav.js and detector releases deps.json pins
// (ADR 0004: each web release offers the source of the libav.js it serves; ADR 0008).
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(path.join(web, "public", "licenses.html"), "utf8");
const deps = JSON.parse(readFileSync(path.join(web, "..", "..", "deps.json"), "utf8")) as { deps: Record<string, { tag: string }> };

describe("licenses.html", () => {
  it("links the releases of the libav.js build and the detector bundle the site serves", () => {
    for (const name of ["libav", "detector"]) {
      expect(page).toContain(`/releases/tag/${deps.deps[name]?.tag}`);
    }
  });

  it("links only licence texts that are served beside it", () => {
    const local = [...page.matchAll(/href="(licenses\/[^"]+)"/g)].map((m) => m[1] as string);

    expect(local.length).toBeGreaterThan(0);
    for (const file of local) expect(existsSync(path.join(web, "public", file)), file).toBe(true);
  });
});
