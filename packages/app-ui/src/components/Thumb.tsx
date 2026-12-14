import { useEffect, useState } from "react";
import type { AppApi } from "../api.js";
import { useApi } from "../useLibrary.js";

const cache = new Map<string, Promise<string>>();

/** LIB-08: a frame a few seconds into the first segment, or at 3 s before a scan. Cached per video and time. */
function thumbnail(api: AppApi, path: string, atMs: number): Promise<string> {
  const key = `${path}@${atMs}`;
  let url = cache.get(key);
  if (!url) {
    url = api.thumbnail(path, atMs).then((f) => {
      const canvas = document.createElement("canvas");
      canvas.width = f.width;
      canvas.height = f.height;
      const g = canvas.getContext("2d");
      if (!g) return "";
      const rgba = new Uint8ClampedArray(f.width * f.height * 4);
      for (let i = 0, j = 0; i < f.data.length; i += 3, j += 4) {
        rgba[j] = f.data[i] as number;
        rgba[j + 1] = f.data[i + 1] as number;
        rgba[j + 2] = f.data[i + 2] as number;
        rgba[j + 3] = 255;
      }
      g.putImageData(new ImageData(rgba, f.width, f.height), 0, 0);
      return canvas.toDataURL("image/jpeg", 0.8);
    });
    url.catch(() => cache.delete(key));
    cache.set(key, url);
  }
  return url;
}

export function Thumb({ path, atMs }: { path: string; atMs: number }) {
  const api = useApi();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    thumbnail(api, path, atMs).then((u) => live && setSrc(u), () => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [api, path, atMs]);
  return src ? <img className="thumb" src={src} alt="" /> : <div className="thumb" />;
}
