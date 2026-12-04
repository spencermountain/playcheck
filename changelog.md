This project follows semVer, where:

- **[major]** is an API, or result-format change
- **[minor]** is a result change
- **[patch]** is a bugfix

<!--
 -->

### Unreleased

- **[major]** - issue severities are now `problem` and `concern` (were `error` and `warning`); file status is `passed`, `concern`, `problem` or `error`; `schemaVersion` 2
- **[change]** - CLI prints one line per file, with details only for problems; `--verbose` lists concerns
- **[change]** - `--quiet` shows only files with problems; `--fail-on` takes `problem` or `concern` (old names still work)
- **[new]** - `decode-error` rule: FFmpeg decoder and demuxer errors (e.g. h264 `mmco`) are problems
- **[new]** - `--deep` / `{ deep: true }` decodes every frame to find corruption
- **[new]** - `severities` export

### 0.1.0 [Nov 2026]

- **[change]** - nicer CLI output
- **[change]** - shorter rule messages; `codec-support` names the affected browsers
- **[change]** - skip `hevc-sample-entry` unless Safari is targeted
- **[new]** - `--concurrency=2` support
- **[new]** - `--quiet` flag and `--browser` alias
- **[new]** - `concurrency`, `onStart` and `onResult` options for `checkGlob`
- **[fix]** - fail once, with an install hint, when FFprobe is missing

### 0.0.1 [Oct 2026]

- first release
