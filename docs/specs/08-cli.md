# 08 — CLI

The CLI is the first app built on the core (phase 3). It proves the core and the desktop adapters
work before any UI exists, and it serves batch users and dataset work.

```
fpvnoise scan    <paths...>  [--step 5s] [--redo] [--json]
fpvnoise link    <paths...>  [--dry-run]
fpvnoise cut     <paths...>  [--out <dir>] [--overwrite] [--dry-run]
fpvnoise run     <paths...>  # scan + link + cut
fpvnoise show    <path>      # print a video's timeline and links
fpvnoise dataset extract <paths...> --out <dir> [--every 2s]   # see 09-dataset
```

- **CLI-01** `todo` Paths may be files or folders (recursive, LIB-02/03).
- **CLI-02** `todo` The CLI uses the same library format as the desktop app. By default it uses its own
  library file in the current folder (`.fpvnoise/library.json`), so CLI runs do not change the
  desktop library unless `--library <file>` points there.
- **CLI-03** `todo` `--dry-run` prints the output plan (OUT-01) without writing anything.
- **CLI-04** `todo` `--json` prints machine-readable results to stdout; progress goes to stderr.
- **CLI-05** `todo` Exit codes: `0` all done, `1` some videos failed (others done), `2` bad usage,
  `3` nothing could run (for example FFmpeg or the model missing).
- **CLI-06** `todo` Ctrl+C cancels cleanly (DET-07, OUT-12).
