import test from 'tape'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fileBlock, summary, gridSummary, reporter, gridPath, textWidth } from '../cli/format.js'
import analyze from '../src/analyze.js'
import { parseDiagnostics } from '../src/probe.js'
import { verdict, playback, pickBrowsers } from '../cli/grid.js'

const cli = fileURLToPath(new URL('../cli/index.js', import.meta.url))
const run = (args) => new Promise((resolve) => {
  execFile(process.execPath, [cli, ...args], (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }))
})
const issue = (severity, rule, message) => ({ severity, rule, message })

test('a passing file is one line', (t) => {
  t.equal(fileBlock({ file: '/media/a.mp4', status: 'passed', issues: [], errors: [] }), '✔ /media/a.mp4')
  t.end()
})

test('a file with only concerns is one line', (t) => {
  const file = { file: '/media/c.mp4', status: 'concern', errors: [], issues: [issue('concern', 'mp4-faststart', 'late index')] }
  t.equal(fileBlock(file), '⚠ /media/c.mp4')
  t.equal(fileBlock(file, { verbose: true }).split('\n').length, 2)
  t.end()
})

test('problems are listed one line each, inside the given width, without concerns', (t) => {
  const file = { file: '/media/b.mp4', status: 'problem', errors: [], issues: [issue('concern', 'hidden', 'x'), issue('problem', 'short', 'first\nsecond'), issue('problem', 'longer-rule', 'x'.repeat(200))] }
  const lines = fileBlock(file, { width: 60 }).split('\n')
  t.equal(lines.length, 3)
  t.equal(lines[0], '✖ /media/b.mp4')
  t.ok(lines[1].startsWith('  │ ✖ short') && lines[1].endsWith('first'))
  t.ok(lines[2].startsWith('  ╰ ✖ longer-rule') && lines[2].endsWith('…'))
  t.ok(lines.every((line) => line.length <= 60))
  t.end()
})

const support = (status) => ({ chrome: { status }, firefox: { status: 'supported' } })
const browsers = [{ name: 'chrome', target: 'chrome' }, { name: 'firefox', target: 'firefox' }]

test('the grid prints a header and one row per file', (t) => {
  const files = [
    { file: '/media/ok.mp4', status: 'passed', issues: [], errors: [] },
    { file: '/media/bad.mp4', status: 'problem', errors: [], issues: [issue('problem', 'decode-error', 'h264: broken')] },
    { file: '/media/gone.mp4', status: 'error', issues: [], errors: [{ message: 'moov atom not found' }] }
  ]
  const print = (options) => {
    let out = ''
    const progress = reporter({ write: (text) => { out += text } }, { browsers, ...options })
    progress.start(files.map((file) => file.file))
    files.forEach((file) => progress.result({ ...file, playback: playback(file, browsers) }))
    progress.done(files.map((file) => ({ ...file, playback: playback(file, browsers) })))
    return out.split('\n')
  }
  const lines = print({})
  t.equal(lines[0], `${' '.repeat(15)}  chrome   firefox`)
  t.equal(lines[1], '/media/ok.mp4       ✔        ✔')
  t.equal(lines[2], '/media/bad.mp4      ✘        ✘')
  t.ok(lines[3].startsWith('/media/gone.mp4'))
  t.ok(lines.includes('3 files · ✘ 2 problems · 1 unreadable'))
  t.equal(gridSummary([{ status: 'passed', playback: { chrome: 'plays', firefox: 'unknown' } }]), '1 file · - 1 unverified')
  t.equal(gridSummary([{ status: 'passed', playback: { chrome: 'plays', firefox: 'plays' } }]), '1 file · ✔ all pass')
  t.notOk(lines.some((line) => line.includes('decode-error')))
  const filtered = print({ problemOnly: true })
  t.notOk(filtered.some((line) => line.includes('ok.mp4')))
  t.ok(filtered.some((line) => line.includes('1 hidden')))
  t.ok(print({ verbose: true }).some((line) => line.includes('decode-error')))
  t.end()
})

test('grid rows are relative to the given path, and long ones keep their end', (t) => {
  t.equal(gridPath('/media/tv/season1/S01E01.mp4', ['/elsewhere', '/media/tv']), 'season1/S01E01.mp4')
  t.equal(gridPath('/media/a.mp4', []), '/media/a.mp4')
  let out = ''
  const progress = reporter({ write: (text) => { out += text }, columns: 30 }, { browsers, bases: ['/media'] })
  const file = { file: `/media/${'x'.repeat(40)}/S01E01.mp4`, status: 'passed', issues: [], errors: [] }
  progress.start([file.file])
  progress.result({ ...file, playback: playback(file, browsers) })
  const row = out.split('\n')[1]
  t.ok(row.startsWith('…') && row.includes('S01E01.mp4     ✔'))
  t.ok(row.length <= 30)
  out = ''
  const wide = reporter({ write: (text) => { out += text }, columns: 300 }, { browsers, bases: ['/media'] })
  const long = { ...file, file: `/media/${'y'.repeat(150)}.mp4` }
  wide.start([long.file])
  wide.result({ ...long, playback: playback(long, browsers) })
  t.equal(out.split('\n')[1].indexOf('✔'), 85)
  t.end()
})

test('accented, emoji and CJK names keep the columns lined up', (t) => {
  let out = ''
  const progress = reporter({ write: (text) => { out += text }, columns: 40 }, { browsers, bases: ['/m'] })
  const names = ['Cafe\u0301 Society.mp4', 'Hello 🎬 world.mp4', '千と千尋の神隠し.mp4', `Amélie ${'ü'.repeat(30)}.mp4`, 'tab\there.mp4']
  const files = names.map((name) => ({ file: `/m/${name}`, status: 'passed', issues: [], errors: [] }))
  progress.start(files.map((file) => file.file))
  files.forEach((file) => progress.result({ ...file, playback: playback(file, browsers) }))
  const rows = out.split('\n').slice(1, 6)
  const column = (row) => textWidth(row.slice(0, row.indexOf('✔')))
  t.ok(rows.every((row) => column(row) === column(rows[0])), rows.join('\n'))
  t.ok(rows[3].startsWith('…') && rows[4].startsWith('tab?here'))
  t.end()
})

test('a browser column is ✘ only where every track of a type is unsupported', (t) => {
  const file = {
    status: 'problem', errors: [],
    streams: [{ index: 0, codec_type: 'video' }, { index: 1, codec_type: 'audio' }],
    assessments: [{ stream: 0, support: support('supported') }, { stream: 1, support: support('unsupported') }],
    issues: [{ ...issue('problem', 'codec-support', 'x'), support: support('unsupported') }]
  }
  t.equal(verdict(file, 'chrome'), 'fails')
  t.equal(verdict(file, 'firefox'), 'plays')
  t.end()
})

test('unknown codecs or containers are "no data"; conditional support and other concerns still play', (t) => {
  const base = { status: 'concern', errors: [], streams: [{ index: 0, codec_type: 'video' }] }
  t.equal(verdict({ ...base, assessments: [{ stream: 0, support: support('unknown') }], issues: [] }, 'chrome'), 'unknown')
  t.equal(verdict({ ...base, assessments: [{ stream: 0, support: support('conditional') }], issues: [] }, 'chrome'), 'plays')
  t.equal(verdict({ ...base, assessments: [], issues: [{ ...issue('concern', 'container-support', 'x'), support: support('unknown') }] }, 'firefox'), 'unknown')
  t.equal(verdict({ ...base, assessments: [{ stream: 0, support: support('supported') }], issues: [{ ...issue('concern', 'hdr-color', 'x'), support: support('unknown') }] }, 'chrome'), 'plays')
  t.equal(verdict({ status: 'error', streams: [], assessments: [], issues: [], errors: [{ message: 'x' }] }, 'chrome'), 'fails')
  t.end()
})

test('--browsers picks columns by their short names', (t) => {
  const known = ['chrome', 'firefox', 'safari', 'edge', 'ios_saf', 'and_chr', 'and_ff']
  t.deepEqual(pickBrowsers([], known).map((browser) => browser.name), ['chrome', 'firefox', 'safari', 'edge', 'ios', 'android'])
  t.deepEqual(pickBrowsers(['Firefox', 'ios', 'ios_saf'], known), [{ name: 'firefox', target: 'firefox' }, { name: 'ios', target: 'ios_saf' }])
  t.throws(() => pickBrowsers(['opera'], known), /Unknown browser: opera/)
  t.end()
})

test('summary counts each file status', (t) => {
  const files = ['passed', 'passed', 'concern', 'error'].map((status) => ({ status }))
  t.equal(summary(files), '✔ 2 passed   ⚠ 1 concern   ✖ 0 problems   ⊘ 1 unreadable   · 4 files')
  t.end()
})

test('FFmpeg error lines are grouped and become a decode-error problem', (t) => {
  const stderr = '[h264 @ 0x5602b3b0a0c0] mmco: unref short failure\n[h264 @ 0x5602b3b0a0c0] mmco: unref short failure\n[mp3float @ 0x1a] Header missing\n'
  const diagnostics = parseDiagnostics(stderr)
  t.deepEqual(diagnostics, [{ source: 'h264', message: 'mmco: unref short failure', count: 2 }, { source: 'mp3float', message: 'Header missing', count: 1 }])
  const metadata = { streams: [{ index: 0, codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' }], format: { format_name: 'mpegts' }, diagnostics }
  const found = analyze(metadata, { compatibility: { features: {} }, browsers: ['chrome'] }).issues.find((item) => item.rule === 'decode-error')
  t.equal(found.severity, 'problem')
  t.equal(found.message, 'h264: mmco: unref short failure (+2 more)')
  t.end()
})

test('demuxer metadata warnings are not decode errors', (t) => {
  const stderr = '[mov,mp4,m4a,3gp,3g2,mj2 @ 0x7f8b1c004a00] Referenced QT chapter track not found\n'
  const metadata = { streams: [{ index: 0, codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' }], format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2' }, diagnostics: parseDiagnostics(stderr) }
  const rules = analyze(metadata, { compatibility: { features: {} }, browsers: ['chrome'] }).issues.map((item) => item.rule)
  t.notOk(rules.includes('decode-error'))
  t.end()
})

test('files inside the working directory print with their relative path', (t) => {
  const file = `${process.cwd()}/media/clips/a.mp4`
  t.equal(fileBlock({ file, status: 'passed', issues: [], errors: [] }), '✔ media/clips/a.mp4')
  t.end()
})

test('recoverable H.264 reference-frame warnings are not decode errors', (t) => {
  const stderr = '[h264 @ 0x7f9e] number of reference frames (0+5) exceeds max (4; probably corrupt input), discarding one\n'
  const metadata = { streams: [{ index: 0, codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' }], format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2' }, diagnostics: parseDiagnostics(stderr) }
  const rules = analyze(metadata, { compatibility: { features: {} }, browsers: ['chrome'] }).issues.map((item) => item.rule)
  t.notOk(rules.includes('decode-error'))
  t.end()
})

test('"Last message repeated" adds to the line before', (t) => {
  const stderr = '[h264 @ 0x1] decode_slice_header error\n    Last message repeated 2 times\n[h264 @ 0x1] no frame!\n'
  t.deepEqual(parseDiagnostics(stderr), [{ source: 'h264', message: 'decode_slice_header error', count: 3 }, { source: 'h264', message: 'no frame!', count: 1 }])
  t.end()
})

test('Apple-only HEVC advice needs a Safari target', (t) => {
  const metadata = { streams: [{ index: 0, codec_type: 'video', codec_name: 'hevc', codec_tag_string: 'hev1' }], format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', tags: { major_brand: 'isom' } } }
  const rules = (browsers) => analyze(metadata, { compatibility: { features: {} }, browsers }).issues.map((item) => item.rule)
  t.notOk(rules(['firefox']).includes('hevc-sample-entry'))
  t.ok(rules(['firefox', 'safari']).includes('hevc-sample-entry'))
  t.end()
})

test('--help lists the options', async (t) => {
  const { code, stdout } = await run(['--help'])
  t.equal(code, 0)
  t.ok(['--concurrency', '--verbose', '--deep', '--browser', '--problem-only', 'firefox', 'android'].every((text) => stdout.includes(text)))
})

test('invalid usage exits 2', async (t) => {
  t.equal((await run(['tests/fixtures', '--concurrency=0'])).code, 2)
  t.equal((await run([])).code, 2)
  t.equal((await run(['tests/fixtures', '--browsers=opera'])).code, 2)
})

test('--json follows --browsers and --problem-only', async (t) => {
  const { stdout } = await run(['tests/fixtures/baseline.mp4', 'tests/fixtures/invalid-box.mp4', '--json', '--browsers=firefox,ios'])
  const report = JSON.parse(stdout)
  t.deepEqual(report.browsers, ['firefox', 'ios'])
  t.deepEqual(report.files.map((file) => Object.keys(file.playback)), [['firefox', 'ios'], ['firefox', 'ios']])
  t.deepEqual(report.files[1].playback, { firefox: 'fails', ios: 'fails' })
  const filtered = JSON.parse((await run(['tests/fixtures/baseline.mp4', 'tests/fixtures/invalid-box.mp4', '--json', '--problem-only'])).stdout)
  t.deepEqual(filtered.files.map((file) => file.file.split('/').pop()), ['invalid-box.mp4'])
})

test('a missing FFprobe fails once', async (t) => {
  const { code, stdout, stderr } = await run(['tests/fixtures', '--ffprobe', '/nonexistent/ffprobe'])
  t.equal(code, 2)
  t.equal(stdout, '')
  t.equal(stderr.trim().split('\n').length, 1)
  t.ok(stderr.includes('FFprobe not found'))
})
