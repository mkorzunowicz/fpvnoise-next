# libav-build

The FFmpeg the web app runs: [libav.js](https://github.com/Yahweasel/libav.js) built to
WebAssembly with only the components in [`components.json`](components.json). It is an **LGPL**
build: no `--enable-gpl` and no encoders ([ADR 0004](../../docs/adr/0004-license-mit-with-lgpl-ffmpeg.md)).
Decoding and encoding are the browser's (WebCodecs); this build reads and writes containers and
cuts and joins by stream copy, with the same `ffmpeg` arguments as the desktop cutter.

## Build

Needs Docker only.

```sh
tools/libav-build/build.sh            # into .cache/libav
tools/libav-build/build.sh some/dir   # elsewhere
```

About 5 minutes. The output:

- `libav-fpvnoise.mjs` / `.js`: the loader. It loads `libav-6.9.8.1-fpvnoise.wasm.*` (plain) or
  `.thr.*` (threads, only when cross-origin isolated and asked for).
- `libav.types.d.ts`: the API types.
- `source/`: what the LGPL asks us to offer with every release: the FFmpeg 8.1 tarball, the
  patches libav.js applies to it, our component config, and the libav.js source (0BSD).

## Check a build

```sh
node tools/libav-build/verify.mjs     # the build in .cache/libav
```

It makes DVR-like inputs with the native FFmpeg (`FPVNOISE_FFMPEG_DIR` or `.cache/ffmpeg-dl`),
runs the desktop cutter's stream-copy arguments through both (a cut from an MJPEG+PCM AVI and from
an H.264+AAC MP4, a flight split over two AVIs joined with the concat demuxer), and fails unless
every output has the same packets. Run it after any change to this folder.

## Changing what is in it

Fragment names are libav.js's (`format-*` = demuxer + muxer, `parser-*`, `bsf-*`, `cli`); see its
`docs/CONFIG.md`. Keep it free of `--enable-gpl` parts (x264, x265, …). The wasm is loaded as its
own file so it can be replaced (LGPL §6); keep it that way.
