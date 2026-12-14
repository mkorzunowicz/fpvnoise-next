/**
 * The app's screens, mounted by a shell (Electron's renderer, the web page) that supplies an AppApi.
 */
import { openLibraryStore } from "@fpvnoise/library-store";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { AppApi } from "./api.js";
import { App } from "./App.js";
import { engineProxy } from "./engineProxy.js";
import "./styles.css";
import { ApiContext, StoreContext } from "./useLibrary.js";

export type { AppApi } from "./api.js";
export type { AppInfo, ScanRequest, WorkProgress } from "./work.js";

/** Opens the library through `api` and renders the app into `element`; a failure to start is shown in its place. */
export function mountApp(element: HTMLElement, api: AppApi): void {
  const root = createRoot(element);
  start(root, api).catch((e: unknown) => {
    root.render(<div className="fatal">fpvnoise could not start: {e instanceof Error ? e.message : String(e)}</div>);
  });
}

async function start(root: ReturnType<typeof createRoot>, api: AppApi): Promise<void> {
  const info = await api.info();
  const store = await openLibraryStore({
    engine: engineProxy(api, info),
    persist: { load: () => api.loadLibrary(), save: (data) => api.saveLibrary(data) },
    files: { stat: (path) => api.stat(path) },
    caseInsensitivePaths: info.platform === "win32" || info.platform === "darwin",
    scanConcurrency: info.scanConcurrency,
  });
  const first = store.getSnapshot().videos[0];
  if (first) store.select(first.path);
  root.render(
    <StrictMode>
      <ApiContext.Provider value={api}>
        <StoreContext.Provider value={store}>
          <App problems={info.problems} />
        </StoreContext.Provider>
      </ApiContext.Provider>
    </StrictMode>,
  );
}
