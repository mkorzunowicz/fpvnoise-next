# TypeScript

Hazards an agent walks into in this repo's TypeScript. `tsconfig.base.json` already enforces
`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax` and
`isolatedModules`; a new error from any of them is yours to fix, not to switch off.

## The core stays platform-free
- `packages/core` compiles with `lib: ["ES2022"]` only: no DOM, no `@types/node`. It must run
  unchanged in Node, browsers and Hermes (React Native). Never add `DOM` to its `lib`, a
  `node:` import, `Buffer`, `process`, `setImmediate` or `fetch`.
- When the core needs a platform type, declare the minimal structural shape it uses and let the
  platform's type satisfy it, as `CancelSignal` does for `AbortSignal` in
  `packages/core/src/ports.ts`. Add a type test (`expectTypeOf`) proving the real type fits.
- Everything the core needs from a platform goes through a port in `ports.ts`. A new need is a
  new or extended port, not an import.
- A core dependency must itself be platform-free and MIT-compatible (ADR 0004). Ask before adding
  one; most needs (bisection, JSON guards, small maths) are a few lines of our own.

## Modules and imports
- `moduleResolution: NodeNext`: relative imports end in `.js` (`./model.js`), even from `.ts`
  files. Without it the build works in Vitest and fails in Node.
- `verbatimModuleSyntax`: type-only imports are `import type`, and type-only re-exports are
  `export type *`. A plain `import` of a type is a compile error, by design.
- The core's public surface is `packages/core/src/index.ts`. Apps import `@fpvnoise/core`,
  never a deep path into `src/`.
- No default exports.

## Time, numbers and buffers
- Every time is **integer milliseconds** (`startMs`, `durationMs`). Never seconds as floats,
  never a formatted string inside the core; formatting for FFmpeg or display happens in the
  adapter or UI. v1 lost up to a second per cut by formatting with `hh:mm:ss`.
- `RgbFrame.data` is RGB24, `width * height * 3` bytes, no row padding. Check the length when
  receiving a frame from an adapter; a stride mismatch silently skews every feature.
- Frame buffers are large. Do not keep them in arrays across a scan; keep the classifier's
  result and drop the frame.

## Types at the edges
- Data from outside (the library JSON, a v1 `.m3u8`, `ffprobe` JSON, ONNX output, IPC) is
  `unknown` until a guard has checked it. No `as LibraryFile` on `JSON.parse` output.
- Mutually exclusive states are one union (`EntryState`, `FrameLabel`); `switch` over them with
  an exhaustive `never` default so a new state is a compile error at every use.
- `@ts-expect-error` with a reason, never `@ts-ignore`; `any` only with a comment saying what
  would remove it.

## Errors and cancellation
- Long operations (scan, cut) take a `CancelSignal` and check it between steps (DET-07, OUT-12).
  Cancelling leaves previous results untouched.
- Throw `Error` subclasses whose message names the video and the time (`"probe failed for
  D:/dvr/ORQA0722.MP4: …"`). One failing video in a batch is recorded on its entry, not thrown
  out of the batch (DET-10).

## Fakes
- A fake port is as strict as its real adapter: it rejects, rounds and answers edge cases the way
  the adapter does (a fractional time the adapter refuses, the frame before or after a time, a
  store each registry owns). A lenient fake keeps tests green while the real run fails. When an
  adapter's behaviour is learned the hard way, put it in the fake and in a test of the fake.
