import type { LibrarySnapshot, LibraryStore } from "@fpvnoise/library-store";
import { createContext, useContext, useSyncExternalStore } from "react";

export const StoreContext = createContext<LibraryStore | null>(null);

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
