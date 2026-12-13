import { useLibrary, useStore } from "../useLibrary.js";

/** Previous and next video in library order (LIB-06): in the top bar, and by the timeline. */
export function VideoStepper(props: { labelled?: boolean }) {
  const store = useStore();
  const library = useLibrary();
  const index = library.videos.findIndex((v) => v.path === library.selected);
  const go = (delta: number): void => {
    const next = library.videos[index + delta];
    if (next) store.select(next.path);
  };
  if (library.videos.length === 0) return null;
  return (
    <>
      <button type="button" onClick={() => go(-1)} disabled={index <= 0} aria-label="Previous video" title="Previous video">
        {props.labelled ? "◀ Previous" : "◀"}
      </button>
      <button type="button" onClick={() => go(1)} disabled={index >= library.videos.length - 1} aria-label="Next video" title="Next video">
        {props.labelled ? "Next ▶" : "▶"}
      </button>
    </>
  );
}
