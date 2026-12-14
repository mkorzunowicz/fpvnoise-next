/**
 * The web shell: checks the browser, gets folder access back after a reload, then mounts the
 * shared screens with the browser's AppApi.
 */
import { mountApp } from "@fpvnoise/app-ui";
import { createWebApi } from "./api.js";
import { createFileRegistry } from "./files.js";
import { idb } from "./idb.js";

const root = document.getElementById("root") as HTMLElement;
const files = createFileRegistry(idb);

function say(text: string, button?: { label: string; onClick(): void }): void {
  root.replaceChildren();
  const box = document.createElement("div");
  box.className = "gate";
  const p = document.createElement("p");
  p.textContent = text;
  box.append(p);
  if (button) {
    const b = document.createElement("button");
    b.className = "primary";
    b.textContent = button.label;
    b.onclick = button.onClick;
    box.append(b);
  }
  root.append(box);
}

async function start(): Promise<void> {
  if (!("showDirectoryPicker" in window) || !("VideoDecoder" in window)) {
    say("fpvnoise on the web needs Chrome or Edge: it reads your folders with the File System Access API and decodes with WebCodecs. The desktop app runs everywhere.");
    return;
  }
  // a browser forgets folder access between visits unless the user chose to keep it
  const roots = [...(await files.roots()).values()];
  const asking: FileSystemHandle[] = [];
  for (const r of roots) if ((await r.queryPermission({ mode: "read" })) !== "granted") asking.push(r);
  if (asking.length > 0) {
    say(`fpvnoise needs to see ${asking.length === 1 ? `"${asking[0]?.name}"` : `your ${asking.length} folders`} again to show your library.`, {
      label: "Allow",
      onClick: () => {
        void (async () => {
          for (const r of asking) await r.requestPermission({ mode: "read" }).catch(() => "denied");
          mountApp(root, createWebApi(files));
        })();
      },
    });
    return;
  }
  mountApp(root, createWebApi(files));
}

void start();
