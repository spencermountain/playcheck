<div align="center">
  <div><b>playcheck</b></div>
  <div>ensure media files play in browsers</div>
  <div><code>npm install playcheck</code></div>
  <div align="center">
    <sub>
      by
      <a href="https://github.com/spencermountain">Spencer Kelly</a>
    </sub>
  </div>
  <div>
    <img width="300" height="8" alt="image" src="https://github.com/user-attachments/assets/a8454327-add3-4486-ad7d-c24be50f9d8d" />
  </div>
</div>
<!--2nd row-->
<div align="center">
  <div>
    <a href="https://npmjs.org/package/playcheck">
    <img src="https://img.shields.io/npm/v/playcheck.svg?style=flat-square" />
  </a>
  </div>
</div>

<!-- spacer -->
<img height="20px" src="https://user-images.githubusercontent.com/399657/68221862-17ceb980-ffb8-11e9-87d4-7b30b6488f16.png"/>

The `<video>` and `<audio>` tags were introduced in 2008 - the idea was to point to a media file, and the browser will just play it.

In practice, reliable playback has proven difficult, based on complex media file internals, in the messy real-world.

18 years later, different variants of different codecs are being adjusted and supported (and dropped!), at a near-monthly rate, across different browsers and platforms, to little fanfare.

<!-- spacer -->
<div align="center">
  <img height="25px" src="https://user-images.githubusercontent.com/399657/68221862-17ceb980-ffb8-11e9-87d4-7b30b6488f16.png"/>
</div>
<div align="center">
  <img height="60px" src="https://user-images.githubusercontent.com/399657/68221632-b9094000-ffb7-11e9-99e0-b48edd6cdf8a.png"/>
</div>

This library is a _**linter**_ for audio and video files - a tool to inspect internal details and determine if given files are likely to play properly in modern browsers, or have any concerns.

<!-- spacer -->
<img height="20px" src="https://user-images.githubusercontent.com/399657/68221862-17ceb980-ffb8-11e9-87d4-7b30b6488f16.png"/>

This is surprisingly difficult -

- not just because all of the _arcane details_ about codecs,
- not just because of the _stone-age tooling_,
- but mostly - because it's hard to get detailed answers about browser support

This library is for validating only, and does not make any modifications to any files.

<!-- spacer -->
<img height="20px" src="https://user-images.githubusercontent.com/399657/68221862-17ceb980-ffb8-11e9-87d4-7b30b6488f16.png"/>

#### Dependencies

[FFmpeg](https://www.ffmpeg.org/) must be installed, same with [Nodejs 24+](https://nodejs.org/en).

```bash
# macOS
brew install ffmpeg

# Debian / Ubuntu
sudo apt install ffmpeg
```

## Usage

```bash
npx playcheck /path/to/movies
npx playcheck /path/to/movies/my-movie.mp4

npx playcheck /path/to/music/ballads --json
```

Each file gets one line. Findings come in two classes:

- **problems** (`✖`) make it unlikely the file will play in at least one target browser: decoder errors, broken file structure, no media streams, or a codec a browser does not support. They are listed beneath the file.
- **concerns** (`⚠`) are worth knowing but should not stop playback, such as a late MP4 index, HDR, or surround audio. The file is marked, but the details are hidden unless you pass `--verbose`.

```
✔ intro.mp4
⚠ late-index.mp4
✖ broken.mp4
  ╰ ✖ decode-error  h264: mmco: unref short failure (+3 more)

✔ 1 passed   ⚠ 1 concern   ✖ 1 problem   ⊘ 0 unreadable   · 3 files
```

```bash
# only care about some browsers
npx playcheck ./media --browsers=firefox,safari

# only show files with problems
npx playcheck ./media --quiet

# decode every frame, to catch corruption past the start of each file (slow)
npx playcheck ./media --deep
```

| option | |
| --- | --- |
| `--audio`, `--video` | only check audio or video files |
| `--browsers <list>` | comma-separated browsers to target (alias: `--browser`) |
| `--os <name>` | operating system to target |
| `--deep` | decode every frame with FFmpeg to find corruption (slow) |
| `--fail-on <level>` | exit 1 on any `problem` (default) or `concern` |
| `-v`, `--verbose` | also list concerns beneath each file |
| `-q`, `--quiet` | only show files with problems |
| `--concurrency <n>` | files to check at once (default 4) |
| `--overrides <file>` | JSON file of support overrides |
| `--ffprobe <path>` | path to the ffprobe binary |
| `--json` | print the full report as JSON |

`playcheck --help` lists the valid browser and system names.

The exit code is `0` when nothing failed, `1` when a file has a problem (or a concern, with `--fail-on=concern`), and `2` when a file could not be read or the command was invalid.

#### Js API

```js
import { checkAudio, checkVideo, checkGlob } from 'playcheck'

const report = await checkVideo('./movie.mp4', {
  browsers: ['chrome', 'firefox', 'safari']
})
console.log(report.issues)
// [{
//   rule: 'mp4-faststart',
//   severity: 'concern',
//   message: 'MP4 index follows media data; startup may be slow.',
//   file: './tests/fixtures/late-index.mp4',
//   category: 'delivery',
//   evidence: [Object],
//   support: [Object],
//   fix: [Object]
// }]
```

`checkVideo()` and `checkAudio()` each accept one file path and return its report
with `issues`, `errors`, and `status`. Each issue's `severity` is `problem` or `concern`
(described by the exported `severities` object), and `status` is `passed`, `concern`,
`problem`, or `error` when the file could not be read. Pass `{ deep: true }` to decode
every frame. Video checks include the file's audio tracks;
`checkAudio()` expects an audio-only file.

Use `checkGlob()` for files, directories, or glob patterns (or an array of these):

```js
const { files } = await checkGlob('./media/**/*.{mp4,m4a,webm}')
files.forEach((file) => console.log(file.file, file.status, file.issues))
```

The batch result contains only `files`, with no accumulated issues or status.
Each file report includes its own compatibility snapshot details. To select only
video or audio files in a batch, pass `{ kind: 'video' }` or `{ kind: 'audio' }`.

Files are checked 4 at a time; pass `{ concurrency: 8 }` to change this. To follow progress,
pass `onStart(files)`, called once with the sorted file list, and `onResult(report)`, called
for each file in that order (with `null` for files skipped by `kind`).

<!-- spacer -->
<img height="20px" src="https://user-images.githubusercontent.com/399657/68221862-17ceb980-ffb8-11e9-87d4-7b30b6488f16.png"/>

### Details

Browser support is determined at time of each release, and not a live lookup.

Support information may lag behind browser changes.
Developers can run `pnpm run update` to refresh the snapshot;

The following checks run where applicable to the file and its streams. `playcheck rules` lists each rule with its class.

**Problems**

- Presence of audio or video streams, excluding attached cover art (`no-media`).
- Errors FFmpeg reports while reading the file and decoding its first frames, such as H.264 `mmco` or missing reference frames; with `--deep`, while decoding every frame (`decode-error`).
- Codec support in each target browser, accounting for alternative tracks of the same type; a problem when every track of a type is unsupported in a target browser, otherwise a concern (`codec-support`).
- Truncated or invalid top-level MP4 box sizes (`mp4-structure-invalid`).

**Concerns: container and streams**

- Container and codec combinations, using file metadata and headers to identify formats such as MP4, MOV, WebM, and Matroska (`container-support`).
- MP4 index placement: whether the `moov` index follows media data and may delay startup; fragmented files are excluded (`mp4-faststart`).
- MP4 inspection reaching its box limit, leaving index placement unknown (`mp4-structure-limited`).

**Concerns: video**

- HEVC in MP4 using the `hev1` sample-entry tag, which may need additional playback verification (`hevc-sample-entry`).
- H.264 pixel formats outside 8-bit 4:2:0 (`h264-pixel-format`).
- VP9 profiles or pixel formats outside profile 0 / 8-bit 4:2:0 (`vp9-profile`).
- HDR transfer metadata indicating PQ or HLG (`hdr-color`).
- Interlaced video, which may display combing artifacts (`interlaced-video`).

**Concerns: audio, including audio tracks in video files**

- AAC profiles other than LC, or an unknown AAC profile (`aac-profile`).
- Audio codecs outside the common AAC, MP3, Opus, Vorbis, FLAC, and 8-bit unsigned / 16-bit little-endian PCM set (`unusual-audio`).
- More than two audio channels, where playback or downmixing depends on the browser and device (`multichannel-audio`).

<!-- spacer -->
<img height="20px" src="https://user-images.githubusercontent.com/399657/68221862-17ceb980-ffb8-11e9-87d4-7b30b6488f16.png"/>

### See also

- [caniuse](https://caniuse.com) - the source of playcheck's browser-support snapshot
- [browser-compat-data](https://github.com/mdn/browser-compat-data) - MDN's machine-readable browser support data
- [Media Capabilities API](https://developer.mozilla.org/en-US/docs/Web/API/Media_Capabilities_API) and [canPlayType()](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/canPlayType) - ask one browser, at runtime, whether it can play a format
- [FFprobe](https://ffmpeg.org/ffprobe.html) - the inspection tool playcheck runs on each file
- [MediaInfo](https://mediaarea.net/en/MediaInfo) and [mediainfo.js](https://github.com/buzz/mediainfo.js) - detailed technical metadata for media files
- [MP4Box.js](https://github.com/gpac/mp4box.js) - parse MP4 box structure in JavaScript
- MDN's guides to [web video codecs](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Video_codecs) and [media containers](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Containers)

<!-- spacer -->
<img height="20px" src="https://user-images.githubusercontent.com/399657/68221862-17ceb980-ffb8-11e9-87d4-7b30b6488f16.png"/>

MIT - PRs welcome
