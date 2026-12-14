# apps/mobile

The repo's [AGENTS.md](../../AGENTS.md) applies; this adds what is particular to the Expo app. How
to build and run it is in [README.md](README.md).

- **Expo changes every SDK.** Before using an Expo, EAS or React Native API, read the docs for the
  SDK in `package.json` (`https://docs.expo.dev/versions/v<major>.0.0/`) or the types under
  `node_modules`; recalled APIs are often renamed or moved.
- **Add Expo packages with `npx expo install <package>`**: it picks the version that matches the SDK.
  The repo's dependency rule (cost, licence, ask before native code) still applies.
- **Routes** live in `src/app/` (Expo Router) and are default exports, the one exception to the
  repo's no-default-exports rule. Everything else lives outside `src/app/`.
- **`android/` is generated** by `npx expo prebuild`: change native setup through `app.json` and
  `plugins/`, never by editing `android/`.
- **Native code** (`modules/fpvnoise-media`): see the README's gotchas before passing objects or
  typed arrays to an Expo module function.
