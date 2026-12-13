import { openLibraryStore } from "@fpvnoise/library-store";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { engineProxy } from "./engineProxy.js";
import "./styles.css";
import { StoreContext } from "./useLibrary.js";

const api = window.fpvnoise;
const root = createRoot(document.getElementById("root") as HTMLElement);

async function start(): Promise<void> {
  const info = await api.info();
  const store = await openLibraryStore({
    engine: engineProxy(api, info),
    persist: { load: () => api.loadLibrary(), save: (data) => api.saveLibrary(data) },
    files: { stat: (path) => api.stat(path) },
    caseInsensitivePaths: info.platform !== "linux",
    scanConcurrency: info.scanConcurrency,
  });
  const first = store.getSnapshot().videos[0];
  if (first) store.select(first.path);
  root.render(
    <StrictMode>
      <StoreContext.Provider value={store}>
        <App problems={info.problems} />
      </StoreContext.Provider>
    </StrictMode>,
  );
}

start().catch((e: unknown) => {
  root.render(<div className="fatal">fpvnoise could not start: {e instanceof Error ? e.message : String(e)}</div>);
});
