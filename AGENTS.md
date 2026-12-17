# AGENTS.md - fpvnoise-next Dev Guide

fpvnoise-next finds the analog static in FPV DVR recordings, keeps the flights, and writes them out
losslessly, joining flights split across files. It succeeds the Windows-only WPF app
[FPV Noise Detector](https://github.com/mkorzunowicz/fpvnoisedetector). It is spec-first: what to
build is in [docs/specs/](docs/specs/00-overview.md), the order in [docs/plan.md](docs/plan.md),
the reasons in [docs/adr/](docs/adr/). One platform-free TypeScript core (`packages/core`) is shared
by a CLI and an Electron desktop app (Windows, macOS, Linux) first, then by an Expo app for the
web, iOS and Android. New prose and code use the words in [GLOSSARY.md](GLOSSARY.md).

## Done
**Green** = `npm run typecheck` and `npm test` both pass (there is no lint yet). Run them before
your first edit too: a failure that was already there is not yours, but say so. Run a check
unpiped, or with `set -o pipefail`: `npm test | tail` reports tail's exit code, so a failing run
reads as passing. Hand long runs to the `checks` agent so their output stays out of the chat.

## Tripwires
Each is *condition → required action*. Many are also rules in `docs/agents/rules.json`, which
`als gate` applies at the moment they fire.
- **Building or changing code** (a request, a spec or an issue) → the `implement` skill.
- **Designing something together** (a plan, a feature, a design question the user wants to think
  through) → offer the `grill-with-docs` skill: it records the decisions as glossary entries and
  ADRs; decisions that become work go to the backlog.
- **A bigger architectural decision** (a new module boundary, a cross-cutting refactor, where a
  seam goes) → `codebase-design` for the words, `improve-codebase-architecture` to survey the
  options before choosing.
- **Backlog work** (adding, refining, closing an item) → GitHub issues in
  `mkorzunowicz/fpvnoise-next` through `gh`, labelled `backlog` (plus `status:ready` once specced);
  never a backlog file. Refinement answers go into the issue body under "Decisions".
- **Opening a PR** → `code-review` first; its description follows the `pr` skill. A PR for an issue names every issue it
  finishes (`Closes #N`), or the merge leaves them open.
- **Any git write** (commit, push, tag) → plain git, only when the user asked for it. Commit
  messages follow the `commit` skill.
- **Changing behaviour a spec describes** → read that spec first; if the change departs from it,
  update the spec in the same commit and say so. Tests name the requirement they cover
  (`it("DET-07: cancelling keeps the previous timeline")`).
- **Creating a file, component or module, or giving an existing one a new concern** → write its
  three-line design note in your reply before coding: **owner** (who it serves), **interface**
  (what callers see), **deletion test** (what breaks if it is removed). The `codebase-design`
  skill has the words.
- **A UI change the user will see** (new screen or component, changed layout or flow) → before
  coding, a self-contained HTML mockup (`html` skill) with 2-3 options side by side, saved under
  `.agent/reports/` and linked; the user picks one. Skip for fixes that restore the intended look
  and for a design the user already gave.
- **Adding a dependency** → say what it costs (size, native build steps, licence, maintenance) and
  offer the standard-library or existing-dependency alternative when one comes close; ask before
  adding one with native code. Licences must be MIT, BSD, Apache-2.0 or similar (ADR 0004); a
  dependency of `packages/core` must also run in Node, browsers and Hermes.
- **A word in the request matches no file, symbol or doc** → ask with your best readings ("Did you
  mean X?") before any development; one clear reading (an obvious typo) → proceed.
- **A lesson** (a check failed and you fixed it, you edited a file you had already committed, you
  reverted, or the user corrected you) → the `retro` skill before you finish.
- **Writing a doc an agent reads** (AGENTS.md, a skill, `docs/agents/`) → the `writing-for-agents`
  skill.
- **Code in `packages/core` needs something from the platform** (files, processes, DOM, Node APIs,
  timers beyond `Promise`) → extend a port in `packages/core/src/ports.ts`; never import it.
- **Changing preprocessing, features, thresholds or the model** → report lost flight time and kept
  noise time on the test set before and after, run the golden fixtures, and bump
  `detectorVersion` ([ML guide](docs/agents/ml.md)).
- **Bundling or calling FFmpeg differently** (a new build, a new flag set, loading its libraries) →
  LGPL build only: a separate process on desktop, the `tools/libav-build` wasm on the web
  ([ADR 0004](docs/adr/0004-license-mit-with-lgpl-ffmpeg.md)); ask before anything else.
- **Anything that writes, moves or deletes video files** → source videos are never touched, output
  goes through a temp file that is verified before rename (OUT-09, OUT-10); ask before any change
  to that rule.

## Ask or proceed
Irreversible, outward-facing, or an ambiguous term → ask. Otherwise pick the smaller, reversible
change, state the assumption in one line, and carry on.

## Read before working on
- **TypeScript anywhere, especially `packages/core`** → [`docs/agents/typescript.md`](docs/agents/typescript.md)
- **Detector: preprocessing, features, model, dataset, training** → [`docs/agents/ml.md`](docs/agents/ml.md)
- **Frame sources and cutters (FFmpeg, platform media APIs)** → [`docs/agents/media.md`](docs/agents/media.md)
- **Desktop app: main, preload, IPC, packaging** → [`docs/agents/electron.md`](docs/agents/electron.md)
- **Any feature** → its spec in [`docs/specs/`](docs/specs/00-overview.md)

## Code
- `packages/core/src/`: one folder per area as it is built: `timeline/`, `scan/`, `classifier/`
  (preprocessing, features, stage logic), `link/`, `output/`, `library/`. Shared types are in
  `model.ts`, port interfaces in `ports.ts`, the public surface in `index.ts`. Areas import each
  other only through their own `index.ts`.
- `packages/ffmpeg/`: the Node adapters (FFmpeg as a child process) shared by the CLI, the
  desktop app and the dataset tools. Platform code used by one app only lives in
  `apps/<name>/src/adapters/` (the Expo native modules, for example).
- `packages/app-ui/`: the desktop and web screens (React). They reach their shell only through
  `AppApi` (`useApi()`); each shell implements it and calls `mountApp`.
- `apps/<name>/` (phase 3 on): `cli`, `desktop`, `web`, `mobile`. Apps import `@fpvnoise/core` and
  `@fpvnoise/ffmpeg` (the web: `@fpvnoise/ffmpeg/recipes`), never their internals.
- `tools/` (phase 2 on): `dataset/` (TypeScript: pre-label, extract frames, review page; see its
  README) and `training/` (Python, to come). `deps/` fetches the detector bundle, libav.js and
  FFmpeg pinned in `deps.json` into `.cache/` (`npm run deps -- fetch`, ADR 0008).
- Times are integer milliseconds everywhere; names end in `Ms`.
- Requirement IDs (`DET-07`) in comments only where the code would otherwise look arbitrary.

## Testing
- **Test first** (`tdd` skill): write it, watch it fail for the right reason, then make it pass.
- **Test through the interface** and test the caller too: a pure function extracted only for
  testing leaves the real bugs in how it is called.
- Vitest runs everything under `packages/` (`*.test.ts` next to the code), type tests included
  (`--typecheck`). Core tests use scripted fake ports, never real video. Adapter tests (phase 3)
  run against fixture videos on all three desktop OSes. Python training code gets pytest when it
  exists.

## Secrets
Secrets reach code through the environment (`.env`, the OS keychain, the CI secret store). To check
whether one is set, ask the user to run a command that reports only `set` or `missing`; to show a
file's shape, read its `.example`. Secret-bearing files (`.env`, `.env.*`, `*.pem`, `*.p12`,
`*.pfx`, code-signing certificates) and commands that print secrets (`env`, `printenv`) are read
only when the user explicitly asks.

## Commits
- **Message** → the `commit` skill (Conventional Commits, a body saying why). Scopes are areas:
  `core`, `scan`, `classifier`, `cli`, `desktop`, `training`, `specs`, `als`.
- **Stage only what belongs together**: with unrelated work in the tree, stage hunks, not whole files.

## Reporting back
Terse; name the files you changed with one reason each; quote the key line of an error and say what
it means. A reply whose turn filed a lesson (`als propose` or `als plus`) ends with a **Lessons**
block just above the TL;DR, so the user can act on it: one line per lesson (rule id, proposed or
+1, the cause), then a link to `.agent/reports/als-knowledge.html` after `npx als knowledge`. Last
thing in every reply: a **TL;DR of at most two sentences** (what happened, what is left).
