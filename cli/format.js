import { basename, isAbsolute, relative } from 'node:path'
import { marks as gridMarks, testedReasons } from './grid.js'

const codes = { bold: 1, dim: 2, red: 31, green: 32, yellow: 33, magenta: 35 }
const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
// One look per file status; issue severities reuse the problem/concern looks.
const looks = {
  passed: { icon: '✔', color: 'green', label: 'passed' },
  concern: { icon: '⚠', color: 'yellow', label: 'concern', plural: 'concerns' },
  problem: { icon: '✖', color: 'red', label: 'problem', plural: 'problems' },
  error: { icon: '⊘', color: 'magenta', label: 'unreadable' }
}

const painter = (color) => (text, ...styles) => {
  if (!color) { return text }
  return `\u001b[${styles.map((style) => codes[style]).join(';')}m${text}\u001b[0m`
}

const oneLine = (text, width) => {
  // Drops FFmpeg's "[demuxer @ 0x…]" prefix, then keeps the first line.
  const flat = String(text).replace(/^\[[^\]]*@ 0x[0-9a-f]+\]\s*/i, '').split('\n')[0].replace(/\s+/g, ' ').trim()
  if (flat.length <= width) { return flat }
  return `${flat.slice(0, Math.max(width - 1, 1))}…`
}

// A file's name with its status icon. Problems (and read errors) hang beneath it off a
// rounded left border; concerns only show with verbose.
// Paths print relative to the working directory, unless the file lives outside it.
const displayPath = (path) => {
  const shown = relative(process.cwd(), path)
  return !shown || shown.startsWith('..') || isAbsolute(shown) ? path : shown
}

const fileBlock = (file, { color = false, width = 100, verbose = false } = {}) => {
  const paint = painter(color)
  const look = looks[file.status]
  const shown = file.issues.filter((issue) => verbose || issue.severity === 'problem')
  const rows = [
    ...shown.map((issue) => ({ look: issue.severity === 'problem' ? looks.problem : looks.concern, rule: issue.rule, message: issue.message })),
    ...file.errors.map((error) => ({ look: looks.error, rule: 'unreadable', message: error.message }))
  ]
  const pad = Math.max(0, ...rows.map((row) => row.rule.length))
  const lines = [`${paint(look.icon, look.color, 'bold')} ${paint(displayPath(file.file), 'bold')}`]
  rows.forEach((row, index) => {
    const border = index === rows.length - 1 ? '╰' : '│'
    const message = oneLine(row.message, width - pad - 10)
    lines.push(`  ${paint(border, 'dim')} ${paint(row.look.icon, row.look.color)} ${paint(row.rule.padEnd(pad), row.look.color)}  ${paint(message, 'dim')}`)
  })
  return lines.join('\n')
}

const summary = (files, { color = false } = {}) => {
  const paint = painter(color)
  const totals = Object.entries(looks).map(([status, look]) => {
    const count = files.filter((file) => file.status === status).length
    const text = `${look.icon} ${count} ${count === 1 ? look.label : look.plural || look.label}`
    return count ? paint(text, look.color, 'bold') : paint(text, 'dim')
  })
  let noun = 'files'
  if (files.length === 1) { noun = 'file' }
  return `${totals.join('   ')}   ${paint(`· ${files.length} ${noun}`, 'dim')}`
}

const format = (report, options) => [...report.files.map((file) => fileBlock(file, options)), '', summary(report.files, options)].join('\n')

// Prints the grid: a header, then one row per file in order as they finish, with a spinner
// (TTY only) naming the file being waited on. With problemOnly, rows without a ✘ are skipped.
// With verbose, each row is followed by the reasons behind it (problems and concerns).
// Terminal columns a string takes up. String length is not enough: macOS often stores accented
// names decomposed ("e" + combining accent, 2 code units, 1 column), emoji take 2 code units,
// and CJK and emoji take 2 columns.
const segmenter = new Intl.Segmenter()
const wide = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|️/u
const graphemes = (text) => [...segmenter.segment(text)].map(({ segment }) => ({ segment, width: wide.test(segment) ? 2 : 1 }))
const textWidth = (text) => graphemes(text).reduce((sum, item) => sum + item.width, 0)
// Fits text into exactly `width` columns: padded with spaces, or cut from the left behind "…".
const fitLeft = (text, width) => {
  const parts = graphemes(text)
  let used = parts.reduce((sum, item) => sum + item.width, 0)
  if (used <= width) { return text + ' '.repeat(width - used) }
  let start = 0
  while (used > width - 1) { used -= parts[start++].width }
  return `…${parts.slice(start).map((item) => item.segment).join('')}${' '.repeat(width - 1 - used)}`
}
// Control characters (a newline in a filename, say) would break the row; show them as "?".
const printable = (text) => text.replace(/\p{Cc}/gu, '?')

const markColors = { plays: 'green', fails: 'red', unknown: 'dim' }
// The name column fits the longest name, up to this many characters (fewer in a narrow terminal).
const maxName = 80
// Grid rows name files relative to the input they came from (bases: absolute directories, one per input).
// A file outside every base, e.g. an input that matched nothing, falls back to displayPath.
const gridPath = (path, bases = []) => {
  const base = bases.find((dir) => {
    const shown = relative(dir, path)
    return shown && !shown.startsWith('..') && !isAbsolute(shown)
  })
  return base ? relative(base, path) : displayPath(path)
}

const reporter = (stream, { color = false, verbose = false, browsers = [], problemOnly = false, bases = [] } = {}) => {
  const paint = painter(color)
  const live = Boolean(stream.isTTY)
  const width = () => stream.columns || 100
  // Every browser column is as wide as the longest name shown; names and marks are centred in it.
  const cell = Math.max(1, ...browsers.map(({ name }) => name.length))
  const center = (text) => {
    const left = Math.floor((cell - text.length) / 2)
    return ' '.repeat(left) + text + ' '.repeat(cell - text.length - left)
  }
  const gridWidth = browsers.length * (cell + 2)
  let nameWidth = 0
  let started = false
  let early = []
  let shown = 0
  let pending = []
  let index = 0
  let frame = 0
  let timer
  const clear = () => { if (live) { stream.write('\r\u001b[2K') } }
  const draw = () => {
    let count = ''
    if (pending.length > 1) { count = paint(`  ${index + 1}/${pending.length}`, 'dim') }
    stream.write(`\r\u001b[2K${paint(frames[frame++ % frames.length], 'yellow')} ${paint(basename(pending[index]), 'dim')}${count}`)
  }
  const stop = () => {
    clearInterval(timer)
    timer = undefined
    clear()
  }
  // Paths too long for the terminal (after the browser columns) keep their end, e.g. "…ason1/S01E01.mp4".
  const header = () => `${' '.repeat(nameWidth)}${browsers.map(({ name }) => `  ${paint(center(name), 'bold')}`).join('')}`.trimEnd()
  const row = (file) => {
    const verdicts = file.playback
    const marks = browsers.map(({ name }) => `  ${paint(center(gridMarks[verdicts[name]]), markColors[verdicts[name]], ...(verdicts[name] === 'unknown' ? [] : ['bold']))}`)
    const lines = [`${paint(fitLeft(printable(gridPath(file.file, bases)), nameWidth), 'dim')}${marks.join('')}`.trimEnd()]
    if (verbose) {
      const tested = testedReasons(file, browsers).map((message) => ({ severity: 'problem', rule: 'tested', message }))
      lines.push(...fileBlock({ ...file, issues: [...tested, ...file.issues] }, { color, verbose, width: width() }).split('\n').slice(1))
    }
    return lines.join('\n')
  }
  const print = (file) => {
    if (!file || (problemOnly && !Object.values(file.playback).includes('fails'))) { return }
    if (!shown++) { stream.write(`${header()}\n`) }
    stream.write(`${row(file)}\n`)
  }
  return {
    start: (files) => {
      started = true
      pending = files
      const names = [...early.filter(Boolean).map((file) => file.file), ...files].map((file) => textWidth(printable(gridPath(file, bases))))
      nameWidth = Math.max(4, Math.min(Math.max(0, ...names), maxName, width() - gridWidth - 1))
      early.forEach(print)
      early = []
      if (!live || !files.length) { return }
      stream.write('\u001b[?25l')
      draw()
      timer = setInterval(draw, 80)
    },
    // A null result means the file was filtered out, so nothing is printed for it.
    // Results that arrive before start (inputs that matched nothing) wait until the column width is known.
    result: (file) => {
      if (!started) { early.push(file); return }
      clear()
      print(file)
      if (!timer) { return }
      index += 1
      if (index < pending.length) { draw() } else { stop() }
    },
    done: (files) => {
      stop()
      if (live) { stream.write('\u001b[?25h') }
      if (!files) { return }
      stream.write(`\n${gridSummary(files, { color, problemOnly })}\n`)
    }
  }
}

// e.g. "40 files · ✘ 6 problems · - 3 unverified · 2 unreadable", or "40 files · ✔ all pass".
// A problem is a file with a ✘ in at least one column (unreadable files are counted in both);
// unverified is a file with no ✘ but a - (no data) somewhere. "All pass" means ✔ in every column.
const gridSummary = (files, { color = false, problemOnly = false } = {}) => {
  const paint = painter(color)
  const failing = files.filter((file) => Object.values(file.playback).includes('fails')).length
  const unverified = files.filter((file) => !Object.values(file.playback).includes('fails') && Object.values(file.playback).includes('unknown')).length
  const unreadable = files.filter((file) => file.status === 'error').length
  const parts = [`${files.length} ${files.length === 1 ? 'file' : 'files'}`]
  if (failing) { parts.push(paint(`${gridMarks.fails} ${failing} ${failing === 1 ? 'problem' : 'problems'}`, 'red', 'bold')) }
  if (unverified) { parts.push(paint(`${gridMarks.unknown} ${unverified} unverified`, 'yellow')) }
  if (!failing && !unverified) { parts.push(paint(`${gridMarks.plays} all pass`, 'green', 'bold')) }
  if (unreadable) { parts.push(paint(`${unreadable} unreadable`, 'magenta')) }
  if (problemOnly && files.length > failing) { parts.push(paint(`${files.length - failing} hidden`, 'dim')) }
  return parts.join(' · ')
}

const systems = ['macos', 'windows', 'linux', 'ios', 'android']
const usage = (browsers) => ({
  usage: 'playcheck <file|directory|glob>... [options]',
  commands: [['rules', 'list every rule'], ['support', 'show the browser support snapshot']],
  options: [
    ['--audio, --video', 'only check audio or video files'],
    ['--browsers <list>', 'comma-separated browser columns, e.g. firefox,chrome (alias: --browser)'],
    ['--problem-only', "only list files with a ✘ (won't play) somewhere"],
    ['--os <name>', 'operating system to target'],
    ['--deep', 'decode every frame to find corruption (slow)'],
    ['--fail-on <level>', 'exit 1 on any problem (default) or concern'],
    ['-v, --verbose', 'list the reasons (problems and concerns) beneath each file'],
    ['--concurrency <n>', 'files to check at once (default 4)'],
    ['--overrides <file>', 'JSON file of support overrides'],
    ['--ffprobe <path>', 'path to the ffprobe binary'],
    ['--json', 'print the report as JSON, with the same browsers and filtering'],
    ['--version', 'print the version'],
    ['-h, --help', 'show this help']
  ],
  browsers,
  systems
})

const help = ({ name, version, description }, browsers, { color = false } = {}) => {
  const paint = painter(color)
  const info = usage(browsers)
  const rows = (pairs, style) => pairs.map(([term, text]) => `  ${paint(term.padEnd(20), style)}${paint(text, 'dim')}`)
  return [
    `${paint(name, 'bold')} ${paint(version, 'dim')}  ${description}`,
    '',
    paint('Usage', 'bold'),
    `  ${info.usage}`,
    ...rows(info.commands.map(([command, text]) => [`playcheck ${command}`, text]), 'yellow'),
    '',
    paint('Options', 'bold'),
    ...rows(info.options, 'yellow'),
    '',
    `${paint('Browsers', 'bold')}  ${info.browsers.join(', ')}`,
    `${paint('Systems', 'bold')}   ${info.systems.join(', ')}`
  ].join('\n')
}

export { fileBlock, summary, gridSummary, gridPath, textWidth, reporter, usage, help }
export default format
