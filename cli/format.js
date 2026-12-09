import { basename, isAbsolute, relative } from 'node:path'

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

// Prints files in order as they finish; the spinner (TTY only) names the file being waited on.
// Only files with problems or read errors are printed, unless verbose.
const reporter = (stream, { color = false, verbose = false } = {}) => {
  const paint = painter(color)
  const live = Boolean(stream.isTTY)
  const options = () => ({ color, verbose, width: stream.columns || 100 })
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
  return {
    start: (files) => {
      pending = files
      if (!live || !files.length) { return }
      stream.write('\u001b[?25l')
      draw()
      timer = setInterval(draw, 80)
    },
    // A null result means the file was filtered out, so nothing is printed for it.
    result: (file) => {
      clear()
      if (file && (verbose || ['problem', 'error'].includes(file.status))) { stream.write(`${fileBlock(file, options())}\n`) }
      if (!timer) { return }
      index += 1
      if (index < pending.length) { draw() } else { stop() }
    },
    done: (files) => {
      stop()
      if (live) { stream.write('\u001b[?25h') }
      if (!files) { return }
      stream.write(`\n${summary(files, options())}\n`)
      if (!verbose && files.some((file) => file.issues.some((issue) => issue.severity === 'concern'))) {
        stream.write(`${paint('Concerns are hidden; use --verbose or --json to see them.', 'dim')}\n`)
      }
    }
  }
}

const systems = ['macos', 'windows', 'linux', 'ios', 'android']
const usage = (browsers) => ({
  usage: 'playcheck <file|directory|glob>... [options]',
  commands: [['rules', 'list every rule'], ['support', 'show the browser support snapshot']],
  options: [
    ['--audio, --video', 'only check audio or video files'],
    ['--browsers <list>', 'comma-separated browsers to target (alias: --browser)'],
    ['--os <name>', 'operating system to target'],
    ['--deep', 'decode every frame to find corruption (slow)'],
    ['--fail-on <level>', 'exit 1 on any problem (default) or concern'],
    ['-v, --verbose', 'also list passing files, and concerns beneath each file'],
    ['--concurrency <n>', 'files to check at once (default 4)'],
    ['--overrides <file>', 'JSON file of support overrides'],
    ['--ffprobe <path>', 'path to the ffprobe binary'],
    ['--json', 'print the full report as JSON'],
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

export { fileBlock, summary, reporter, usage, help }
export default format
