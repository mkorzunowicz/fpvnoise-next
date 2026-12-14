# apps

Empty until their phase (see [docs/plan.md](../docs/plan.md)):

| Folder | Phase | What |
|---|---|---|
| `cli/` | 3 | `fpvnoise` command, Node adapters (FFmpeg, onnxruntime-node) |
| `desktop/` | 4 | Electron app, reuses the CLI's adapters |
| `mobile/` | 5–6 | Expo app for iOS, Android and web; Android first (see its README) |

Add an app's folder to `workspaces` in the root `package.json` when it gets its own `package.json`.
