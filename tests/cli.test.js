import test from 'tape'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fileBlock, summary } from '../cli/format.js'
import analyze from '../src/analyze.js'

const cli = fileURLToPath(new URL('../cli/index.js', import.meta.url))
const run = (args) => new Promise((resolve) => {
  execFile(process.execPath, [cli, ...args], (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }))
})
const issue = (severity, rule, message) => ({ severity, rule, message })

test('a passing file is one line', (t) => {
  t.equal(fileBlock({ file: '/media/a.mp4', status: 'passed', issues: [], errors: [] }), '✔ a.mp4')
  t.end()
})

test('issues are one line each, inside the given width', (t) => {
  const file = { file: '/media/b.mp4', status: 'failed', errors: [], issues: [issue('warning', 'short', 'first\nsecond'), issue('error', 'longer-rule', 'x'.repeat(200))] }
  const lines = fileBlock(file, { width: 60 }).split('\n')
  t.equal(lines.length, 3)
  t.equal(lines[0], '✖ b.mp4')
  t.ok(lines[1].startsWith('  │ ⚠ short') && lines[1].endsWith('first'))
  t.ok(lines[2].startsWith('  ╰ ✖ longer-rule') && lines[2].endsWith('…'))
  t.ok(lines.every((line) => line.length <= 60))
  t.end()
})

test('summary counts each file status', (t) => {
  const files = ['passed', 'passed', 'warning', 'error'].map((status) => ({ status }))
  t.equal(summary(files), '✔ 2 passed   ⚠ 1 warned   ✖ 0 failed   ⊘ 1 unreadable   · 4 files')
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
  t.ok(['--concurrency', '--quiet', '--browser', 'firefox'].every((text) => stdout.includes(text)))
})

test('invalid usage exits 2', async (t) => {
  t.equal((await run(['tests/fixtures', '--concurrency=0'])).code, 2)
  t.equal((await run([])).code, 2)
})

test('a missing FFprobe fails once', async (t) => {
  const { code, stdout, stderr } = await run(['tests/fixtures', '--ffprobe', '/nonexistent/ffprobe'])
  t.equal(code, 2)
  t.equal(stdout, '')
  t.equal(stderr.trim().split('\n').length, 1)
  t.ok(stderr.includes('FFprobe not found'))
})
