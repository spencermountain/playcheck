## Install

Requires Node 24+, pnpm, and `ffmpeg`/`ffprobe` on your PATH (or set `FFMPEG_PATH`).

```bash
pnpm install
```

## Sample files (manual)

Larger test videos in `tests/samples/`, for judging real playback by eye and ear. These are git-ignored, so generate them first.

- `pnpm files:generate` - creates the test video files. Existing files are skipped; delete one (or the folder) to regenerate it. Samples your ffmpeg build can't encode (e.g. no AV1 encoder) are reported as errors and skipped later.
- `pnpm files:test <safari|chrome|firefox>` - evaluate if these test files work. Opens each sample in that browser (automatically on macOS, port 4180) and records your answer for each one:
  - `y` = ok - picture and sound played normally
  - `c` = concern - played, with minor glitches
  - `n` = problem - video or audio did not work

  Answers are saved as you go to `tests/playback-results/<browser>-<date>.json`. Ctrl+C when done.

- `pnpm files:test --summary` - prints a table of the latest answers per browser, next to what playcheck expects. `*` marks answers that disagree.

## Occasonally:

- `pnpm test` - runs the unit tests in `tests/*.test.js` (tape)
- `pnpm lint` - runs eslint
- `pnpm watch` - runs `scratch.js`, which checks one file and prints its issues. Pass a path to try your own: `node scratch.js ./my-video.mp4`

## Browser-support data

- `pnpm run update` - downloads the latest [caniuse](https://caniuse.com) data and rewrites `src/compat/latest.json` with the current version of each target browser. Manual corrections live in `src/compat/overrides.json` and are not touched.

## Fixtures (automated)

Tiny half-second media files in `tests/fixtures/`, one pair per rule. These are committed.

- `pnpm fixtures` - creates any missing fixtures with ffmpeg. Existing files are skipped; delete one to regenerate it.
- `pnpm verify:fixtures` - checks every rule against `tests/fixtures/expectations.json`: the `fail` file must trigger the rule, the `pass` file must not, and any suggested ffmpeg fix must actually clear the issue. Fails if a rule has no expectation.
- `pnpm browser` - serves the fixtures at http://127.0.0.1:4179 (change with `PORT`). Open it in any browser and click _Run playback checks_: it tries to load, play and seek each fixture (muted), then saves the report to `tests/browser-results/<timestamp>.json`.

## Where the scripts live

```
scripts/
  update.js        pnpm run update
  files/           manual samples (tests/samples/)
    generate.js    pnpm files:generate
    test.js        pnpm files:test
    samples.js     sample definitions, shared by both
    page/          the page test.js serves
  fixtures/        automated fixtures (tests/fixtures/)
    generate.js    pnpm fixtures
    verify.js      pnpm verify:fixtures
    browser.js     pnpm browser
    cases.js       fixture definitions, shared by generate.js and browser.js
    structure.js   hand-built MP4 structure fixtures, used by generate.js
    page/          the page browser.js serves
```

## Releasing

`pnpm publish` runs `prepublishOnly` first: `pnpm lint && pnpm test && pnpm run verify:fixtures`.
