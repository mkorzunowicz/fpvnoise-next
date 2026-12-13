/**
 * The only bridge between the sandboxed renderer and main: named functions, no ipcRenderer
 * (docs/agents/electron.md). Exposed as `window.fpvnoise`.
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import { CHANNELS, VIDEO_SCHEME, type DesktopApi, type WorkProgress } from "../shared/ipc.js";

const api: DesktopApi = {
  info: () => ipcRenderer.invoke(CHANNELS.info),
  pickFolders: () => ipcRenderer.invoke(CHANNELS.pickFolders),
  // getPathForFile gives "" for a File the page made itself, so the page cannot name paths to open
  addDropped: (files) => ipcRenderer.invoke(CHANNELS.addDropped, files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  stat: (path) => ipcRenderer.invoke(CHANNELS.stat, path),
  loadLibrary: () => ipcRenderer.invoke(CHANNELS.loadLibrary),
  saveLibrary: (data) => ipcRenderer.invoke(CHANNELS.saveLibrary, data),
  probe: (path) => ipcRenderer.invoke(CHANNELS.probe, path),
  scan: (id, path, request) => ipcRenderer.invoke(CHANNELS.scan, id, path, request),
  save: (id, file, options) => ipcRenderer.invoke(CHANNELS.save, id, file, options),
  encoders: () => ipcRenderer.invoke(CHANNELS.encoders),
  thumbnail: (path, atMs) => ipcRenderer.invoke(CHANNELS.thumbnail, path, atMs),
  continuity: (a, b) => ipcRenderer.invoke(CHANNELS.continuity, a, b),
  pickOutputFolder: () => ipcRenderer.invoke(CHANNELS.pickOutputFolder),
  preview: (id, path) => ipcRenderer.invoke(CHANNELS.preview, id, path),
  cancel: (id) => ipcRenderer.send(CHANNELS.cancel, id),
  onProgress(listener) {
    const wrapped = (_: IpcRendererEvent, id: string, progress: WorkProgress): void => listener(id, progress);
    ipcRenderer.on(CHANNELS.progress, wrapped);
    return () => void ipcRenderer.removeListener(CHANNELS.progress, wrapped);
  },
  videoUrl: (path) => `${VIDEO_SCHEME}://video/${encodeURIComponent(path)}`,
};

contextBridge.exposeInMainWorld("fpvnoise", api);
