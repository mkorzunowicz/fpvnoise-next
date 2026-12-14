import { mountApp } from "@fpvnoise/app-ui";

const bridge = window.fpvnoise;
// Electron's preload takes File objects (it reads their paths); the rest of the bridge is AppApi as is.
mountApp(document.getElementById("root") as HTMLElement, { ...bridge, addDropped: (data) => bridge.addDropped([...data.files]) });
