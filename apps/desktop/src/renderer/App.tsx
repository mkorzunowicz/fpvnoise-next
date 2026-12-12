import { useState } from "react";
import { BatchView } from "./components/BatchView.js";
import { Editor } from "./components/Editor.js";
import { TopBar, type View } from "./components/TopBar.js";
import { useLibrary } from "./useLibrary.js";

export function App({ problems }: { problems: string[] }) {
  const library = useLibrary();
  const [view, setView] = useState<View>("editor");
  const [settings, setSettings] = useState(false);
  return (
    <div className="app">
      <TopBar view={view} onView={setView} settings={settings} onSettings={setSettings} />
      {problems.map((p) => (
        <div className="banner" key={p}>{p}</div>
      ))}
      {library.persistError ? <div className="banner">The library could not be saved: {library.persistError}</div> : null}
      {library.videos.length === 0 ? (
        <div className="empty">
          <h1>Open a folder of DVR recordings</h1>
          <p>fpvnoise finds the static, keeps the flights and saves them without re-encoding. Your videos are never changed.</p>
        </div>
      ) : view === "editor" ? (
        <Editor settings={settings} />
      ) : (
        <BatchView settings={settings} onEdit={() => setView("editor")} />
      )}
    </div>
  );
}
