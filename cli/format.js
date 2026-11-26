import { basename } from 'node:path'

const codes = { bold: 1, dim: 2, red: 31, green: 32, yellow: 33, magenta: 35 }
const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
// One look per file status; issue severities reuse the failed/warning looks.
const looks = {
  passed: { icon: '✔', color: 'green', label: 'passed' },
  warning: { icon: '⚠', color: 'yellow', label: 'warned' },
  failed: { icon: '✖', color: 'red', label: 'failed' },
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

// A file's name with its status icon, then its issues hanging off a rounded left border.
const fileBlock = (file, { color = false, width = 100 } = {}) => {
  const paint = painter(color)
  const look = looks[file.status]
  const rows = [
    ...file.issues.map((issue) => ({ look: issue.severity === 'error' ? looks.failed : looks.warning, rule: issue.rule, message: issue.message })),
    ...file.errors.map((error) => ({ look: looks.error, rule: 'unreadable', message: error.message }))
  ]
  const pad = Math.max(0, ...rows.map((row) => row.rule.length))
  const lines = [`${paint(look.icon, look.color, 'bold')} ${paint(basename(file.file), 'bold')}`]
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
    const text = `${look.icon} ${count} ${look.label}`
    return count ? paint(text, look.color, 'bold') : paint(text, 'dim')
  })
  let noun = 'files'
  if (files.length === 1) { noun = 'file' }
  return `${totals.join('   ')}   ${paint(`· ${files.length} ${noun}`, 'dim')}`
}

const format = (report, options) => [...report.files.map((file) => fileBlock(file, options)), summary(report.files, options)].join('\n\n')

// Prints files in order as they finish; the spinner (TTY only) names the file being waited on.
const reporter = (stream, { color = false, quiet = false } = {}) => {
  const paint = painter(color)
  const live = Boolean(stream.isTTY)
  const options = () => ({ color, width: stream.columns || 100 })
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
      if (file && !(quiet && file.status === 'passed')) { stream.write(`${fileBlock(file, options())}\n\n`) }
      if (!timer) { return }
      index += 1
      if (index < pending.length) { draw() } else { stop() }
    },
    done: (files) => {
      stop()
      if (live) { stream.write('\u001b[?25h') }
      if (files) { stream.write(`${summary(files, options())}\n`) }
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
    ['--fail-on <level>', 'exit non-zero on error (default) or warning'],
    ['-q, --quiet', 'hide files that passed'],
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
