import type { LibrarySnapshot, LibraryStore } from "@fpvnoise/library-store";
import type { AppApi } from "./api.js";
import { createContext, useContext, useSyncExternalStore } from "react";

export const StoreContext = createContext<LibraryStore | null>(null);
export const ApiContext = createContext<AppApi | null>(null);

/** The shell's API (Electron's preload bridge, or the browser's). */
export function useApi(): AppApi {
  const api = useContext(ApiContext);
  if (!api) throw new Error("no app api");
  return api;
}

export function useStore(): LibraryStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error("no library store");
  return store;
}

/** The store's current snapshot; re-renders on every change (ADR 0006). */
export function useLibrary(): LibrarySnapshot {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** Adds videos (from the folder picker or a drop) and selects the first one if nothing is selected yet. */
export function useAddVideos(): (paths: readonly string[]) => Promise<void> {
  const store = useStore();
  return async (paths) => {
    if (paths.length === 0) return;
    await store.addVideos(paths);
    const s = store.getSnapshot();
    if (s.selected === null) store.select(s.videos[0]?.path ?? null);
  };
}
