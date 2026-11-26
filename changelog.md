This project follows semVer, where:

- **[major]** is an API, or result-format change
- **[minor]** is a result change
- **[patch]** is a bugfix

<!--
 -->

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
