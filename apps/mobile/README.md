# fpvnoise mobile

The Expo app for phones (phase 6, [docs/plan.md](../../docs/plan.md)); Android first. It runs the
shared core and library store in-process ([ADR 0006](../../docs/adr/0006-engine-and-library-store.md)).
The phone parts live in [`modules/fpvnoise-media`](modules/fpvnoise-media): a Kotlin Expo module
that reads frames (`MediaExtractor`, `MediaMetadataRetriever`) and runs stage 2
(`onnxruntime-android`). [`src/adapters`](src/adapters) turns it into the core's ports.

## What works, what does not yet

Works on Android: adding a folder (an SD card) or videos, probing, scanning with stage 1 and stage 2,
progress and cancel, removing a video (hold it), and keeping the library between runs. Scanning was
checked against the desktop on two DVR files (same segments); the golden fixtures (CLS-12) have not
been run on the phone yet.

Not built yet: thumbnails (LIB-08) and the text filter (LIB-07); the per-video screen (player,
timeline, flights); the Review tab (doubtful flights, joins to check); saving flights (the cutter
says so) and the Saved tab; iOS; the web.

## Run it on Android

Needs the Android SDK (an emulator or a phone with USB debugging) and a JDK; Android Studio's
bundled one works:

```sh
export JAVA_HOME="/c/Program Files/Android/Android Studio/jbr"   # Windows, Git Bash
npm run android      # from apps/mobile: builds the packages, copies the models, builds and installs
```

- The detector bundle comes from `.cache/detector` (`npm run deps -- fetch`, pinned in `deps.json`),
  or `FPVNOISE_DETECTOR_DIR`. It is copied into `assets/detector` (git-ignored).
- With native code the app is a development build, not Expo Go. After changing Kotlin or
  `app.json`, build again; JavaScript changes reload through Metro (`npm start`).
- `android/` is generated (`npx expo prebuild`); configure it through `app.json` and `plugins/`.
- On Windows, `plugins/withLongPathCmake.js` points Gradle at the SDK's newest CMake: the default
  one cannot build react-native-reanimated's long paths.

## Gotchas

- A cancel waits for the frame batch in hand: one native call cannot be interrupted.

- An Expo module function runs on a background queue; an object or typed-array argument read there
  crashes Hermes. Pass plain numbers and strings to `AsyncFunction`s, and copy typed arrays in a
  synchronous `Function` first (`putModelInput`).
- In this Expo version `File.write` and `File.move` return promises: await them.
