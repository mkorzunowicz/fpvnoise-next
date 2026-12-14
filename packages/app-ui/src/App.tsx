import { useState, type DragEvent } from "react";
import { Editor, type SidePanel } from "./components/Editor.js";
import { TopBar } from "./components/TopBar.js";
import { useAddVideos, useApi, useLibrary } from "./useLibrary.js";

const carriesFiles = (e: DragEvent): boolean => e.dataTransfer.types.includes("Files");

export function App({ problems }: { problems: string[] }) {
  const library = useLibrary();
  const api = useApi();
  const add = useAddVideos();
  const [side, setSide] = useState<SidePanel>("flights");
  const [dragging, setDragging] = useState(false);

  // LIB-01: files and folders dropped anywhere on the window
  const drop = async (e: DragEvent): Promise<void> => {
    e.preventDefault();
    setDragging(false);
    await add(await api.addDropped(e.dataTransfer));
  };
  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(e) => e.relatedTarget === null && setDragging(false)}
      onDrop={(e) => void drop(e)}
    >
      <TopBar side={side} onSide={setSide} />
      {problems.map((p) => (
        <div className="banner" key={p}>{p}</div>
      ))}
      {library.persistError ? <div className="banner">The library could not be saved: {library.persistError}</div> : null}
      {library.videos.length === 0 ? (
        <div className="empty">
          <h1>Open a folder of DVR recordings</h1>
          <p>Use Open folder…, or drop videos or folders here. fpvnoise finds the static, keeps the flights and saves them without re-encoding. Your videos are never changed.</p>
        </div>
      ) : (
        <Editor side={side} />
      )}
      {dragging ? <div className="drop-over">Drop to add videos</div> : null}
    </div>
  );
}
