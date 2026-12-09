# fpvnoise-next

Cross-platform successor to [FPV Noise Detector](https://github.com/mkorzunowicz/fpvnoisedetector).

Analog FPV DVR recordings are full of static between battery packs. When the goggles lose the
signal, the DVR keeps recording noise, which wastes disk space because noise barely compresses.
This project finds the noise, keeps the actual flights, cuts them out without re-encoding, and
joins flights that the DVR split across several files.

## Status

Specs and groundwork only. Start with [docs/specs/00-overview.md](docs/specs/00-overview.md),
then [docs/plan.md](docs/plan.md).

## Layout

```
AGENTS.md       how coding agents work here (CLAUDE.md imports it)
GLOSSARY.md     the domain words specs, code and tests use
.claude/        agent skills, the checks agent, and the als recorder hooks
docs/
  specs/        what we build: requirements with IDs and acceptance criteria
  adr/          why we chose what we chose
  agents/       stack guides for agents, and rules.json (the als rule catalog)
  plan.md       phases, order, and the definition of done for each phase
packages/
  core/         platform-free TypeScript: scanning, timelines, linking, output planning
apps/           (empty until their phase) cli, desktop, mobile-and-web
tools/          (empty until phase 2) dataset extraction and model training
```

## Development

Requires Node 22+.

```sh
npm install
npm run typecheck
npm test
```

## License

MIT. See [LICENSE](LICENSE) and [ADR 0004](docs/adr/0004-license-mit-with-lgpl-ffmpeg.md) for how
third-party pieces (FFmpeg in particular) fit with that.
