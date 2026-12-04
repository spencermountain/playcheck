// Entry point: manual playback check. Opens every sample in a real browser and records your answers.
// usage:
//   pnpm run files:test firefox     (or safari, chrome; opens the browser on macOS)
//   pnpm run files:test --summary   (latest answers per browser; * marks answers that disagree with `expect`)
// Answers use playcheck's classes, so they compare directly with `expect`:
//   y = ok       picture and sound played normally
//   c = concern  played, but with minor glitches (a stutter, brief freeze, slow start)
//   n = problem  video or audio did not work, or the file did not play
// Answers are saved after each sample to tests/playback-results/<browser>-<date>.json.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { extname } from 'node:path'
import { spawn } from 'node:child_process'
import { platform, release, arch } from 'node:os'
import samples from './samples.js'

const results = new URL('../../tests/playback-results/', import.meta.url)
const media = new URL('../../tests/samples/', import.meta.url)
const apps = { safari: 'Safari', chrome: 'Google Chrome', firefox: 'Firefox' }
const answers = { y: 'ok', c: 'concern', n: 'problem' }
// Results saved before the answers matched playcheck's classes ('partial' stays as-is: it mixed glitches with no sound).
const legacy = { played: 'ok', failed: 'problem' }

// A concern sample should still play, so 'ok' or 'concern' both agree with it.
const matches = (answer, expect) => answer === expect || (expect === 'concern' && answer === 'ok')

const summary = async () => {
  const files = (await readdir(results).catch(() => [])).filter((file) => file.endsWith('.json')).sort()
  // Later files win, so each browser shows its most recent answer.
  const latest = {}
  for (const file of files) {
    const report = JSON.parse(await readFile(new URL(file, results), 'utf8'))
    latest[report.browser] ||= {}
    report.results.forEach((result) => { latest[report.browser][result.file] = legacy[result.answer] || result.answer })
  }
  const browsers = Object.keys(latest).sort()
  if (!browsers.length) { console.log('No playback results yet.'); return }
  const width = Math.max(...samples.map((sample) => sample.name.length))
  console.log(['sample'.padEnd(width), 'expect '.padEnd(8), ...browsers.map((name) => name.padEnd(9))].join('  '))
  samples.forEach(({ name, expect }) => {
    console.log([name.padEnd(width), expect.padEnd(8), ...browsers.map((browser) => {
      const answer = latest[browser][name]
      return (answer ? `${answer}${matches(answer, expect) ? '' : '*'}` : '-').padEnd(9)
    })].join('  '))
  })
}

const serve = async (browser) => {
  const port = Number(process.env.PORT || 4180)
  const origin = `http://127.0.0.1:${port}`
  const date = new Date().toISOString().slice(0, 10)
  const output = new URL(`${browser}-${date}.json`, results)
  const types = { '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.ts': 'video/mp2t', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo' }
  // Samples that generate.js could not build (e.g. no AV1 encoder in this FFmpeg) are skipped, not fatal.
  const hashes = {}
  const missing = []
  for (const { name } of samples) {
    const data = await readFile(new URL(name, media)).catch((error) => { if (error.code !== 'ENOENT') { throw error } })
    if (data) { hashes[name] = createHash('sha256').update(data).digest('hex') } else { missing.push(name) }
  }
  const available = samples.filter((sample) => hashes[sample.name])
  if (!available.length) { throw new Error('No samples found. Run: pnpm run files:generate') }
  if (missing.length) { console.warn(`Skipping ${missing.length} sample(s) not built: ${missing.join(', ')}\nRun pnpm run files:generate to see why (its output lists an error per sample).`) }
  const names = new Set(available.map((sample) => sample.name))
  await mkdir(results, { recursive: true })
  const report = { browser, userAgent: null, recordedAt: new Date().toISOString(), host: { platform: platform(), release: release(), arch: arch() }, answers: { ok: 'picture and sound played normally', concern: 'played, with minor glitches (stutter, brief freeze, slow start)', problem: 'video or audio did not work, or did not play' }, results: [] }

  const respond = async (request, response) => {
    const url = new URL(request.url, origin)
    if (url.pathname === '/answer' && request.method === 'POST') {
      if (request.headers.origin !== origin) { response.writeHead(403).end(); return }
      let text = ''
      for await (const chunk of request) {
        text += chunk
        if (text.length > 20000) { response.writeHead(413).end(); return }
      }
      const { file, answer, auto, userAgent } = JSON.parse(text)
      if (!names.has(file) || !Object.values(answers).includes(answer)) { response.writeHead(400).end(); return }
      report.userAgent = String(userAgent).slice(0, 500)
      const sample = samples.find((item) => item.name === file)
      report.results = report.results.filter((item) => item.file !== file)
      report.results.push({ file, expect: sample.expect, answer, sha256: hashes[file], auto })
      report.results.sort((a, b) => [...names].indexOf(a.file) - [...names].indexOf(b.file))
      await writeFile(output, JSON.stringify(report, null, 2) + '\n')
      console.log(`${answer.padEnd(8)} ${file}`)
      response.writeHead(204).end()
      return
    }
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return }
    let data
    let type
    if (url.pathname === '/samples') {
      type = 'application/json'
      data = Buffer.from(JSON.stringify(available.map(({ name, about }) => ({ name, about }))))
    } else if (url.pathname === '/' || url.pathname === '/client.js') {
      const name = url.pathname === '/' ? 'index.html' : 'client.js'
      data = await readFile(new URL(`./page/${name}`, import.meta.url))
      type = name.endsWith('.js') ? 'text/javascript' : 'text/html'
    } else if (url.pathname.startsWith('/media/') && names.has(url.pathname.slice(7))) {
      const file = url.pathname.slice(7)
      data = await readFile(new URL(file, media))
      type = types[extname(file)]
    } else { response.writeHead(404).end(); return }
    response.setHeader('Content-Type', type)
    response.setHeader('Accept-Ranges', 'bytes')
    response.setHeader('Cache-Control', 'no-store')
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
    if (range) {
      const start = Number(range[1])
      const end = Math.min(Number(range[2] || data.length - 1), data.length - 1)
      if (start > end) { response.writeHead(416, { 'Content-Range': `bytes */${data.length}` }).end(); return }
      response.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Content-Length': end - start + 1 })
      data = data.subarray(start, end + 1)
    } else { response.setHeader('Content-Length', data.length) }
    response.end(request.method === 'HEAD' ? undefined : data)
  }
  const server = createServer((request, response) => {
    respond(request, response).catch((error) => { console.error(error.message); response.writeHead(500).end() })
  })
  server.listen(port, '127.0.0.1', () => {
    const page = `${origin}/?browser=${browser}`
    console.log(`Checking ${names.size} samples in ${browser}. Answers save to tests/playback-results/${browser}-${date}.json`)
    console.log(`Page: ${page}  (Ctrl+C when done)`)
    if (platform() === 'darwin' && apps[browser]) { spawn('open', ['-a', apps[browser], page], { stdio: 'ignore' }) }
  })
}

const [argument] = process.argv.slice(2)
if (argument === '--summary') {
  await summary()
} else if (/^[a-z][a-z0-9-]{0,30}$/.test(argument || '')) {
  try { await serve(argument) } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
} else {
  console.error('usage: pnpm run files:test <safari|chrome|firefox> | --summary')
  process.exitCode = 1
}
