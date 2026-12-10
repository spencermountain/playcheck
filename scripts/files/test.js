// Entry point: manual playback check. Opens every sample in a real browser and records your answers.
// usage:
//   pnpm run files:test firefox          (or safari, chrome; opens the browser on macOS)
//   pnpm run files:test ios              (or android; serves on your network, open the printed link on your phone)
//   pnpm run files:test ios --sim        (opens Safari in the iOS Simulator; needs Xcode)
//   pnpm run files:test android --sim    (opens Chrome on an Android emulator or USB phone via adb)
//   pnpm run files:test any-name --lan   (serves on your network so a phone can open it)
//   pnpm run files:test --summary        (latest answers per browser; * marks answers that disagree with `expect`)
// Every video sample has a moving picture and a beeping tone (audio samples: just the tone):
//   y = ok       you saw the picture move AND heard the tone
//   n = problem  no picture, no sound, or it did not play at all
// Samples are ordered so the ones expected to play come first: this browser's previous answers
// if there are any, otherwise playcheck's `expect` (ok and concern before problem).
// Answers save as you go to results/<browser>-latest.json. When a new run saves its first
// answer, the old latest file moves to results/previous/<browser>-<time>.json.
// When every sample is answered (or on Ctrl+C), it prints where playcheck's own verdict for
// that browser disagrees with what you saw, and which answers changed since the last run.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile, writeFile, mkdir, readdir, rename } from 'node:fs/promises'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, execFile } from 'node:child_process'
import { platform, release, arch, networkInterfaces } from 'node:os'
import samples, { ffmpeg, ffprobe } from './samples.js'
import { checkGlob } from '../../src/index.js'
import { writeGrid } from './grid.js'

const results = new URL('../../results/', import.meta.url)
const previous = new URL('previous/', results)
const media = new URL('../../tests/samples/', import.meta.url)
const apps = { safari: 'Safari', chrome: 'Google Chrome', firefox: 'Firefox' }
const answers = ['ok', 'problem']
// Older results used other words; 'concern' and 'played' both mean it played.
const legacy = { played: 'ok', concern: 'ok', failed: 'problem' }
const plays = (value) => (legacy[value] || value) !== 'problem'

// Browser names you can pass, mapped to playcheck's compatibility targets.
const targets = { chrome: 'chrome', firefox: 'firefox', safari: 'safari', edge: 'edge', 'ios-safari': 'ios_saf', ios: 'ios_saf', 'android-chrome': 'and_chr', android: 'and_chr', 'android-firefox': 'and_ff' }

const latestFile = (browser) => new URL(`${browser}-latest.json`, results)
const readReport = (url) => readFile(url, 'utf8').then(JSON.parse, (error) => { if (error.code !== 'ENOENT') { throw error } })

// Whether an answer agrees with playcheck's guess: ok and concern samples should play, problem ones should not.
const matches = (answer, expect) => plays(answer) === (expect !== 'problem')

const summary = async () => {
  const files = (await readdir(results).catch(() => [])).filter((file) => file.endsWith('-latest.json')).sort()
  const latest = {}
  for (const file of files) {
    const report = await readReport(new URL(file, results))
    latest[report.browser] = Object.fromEntries(report.results.map((result) => [result.file, legacy[result.answer] || result.answer]))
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

// What playcheck itself (with --deep) says about each sample for this browser.
const verdicts = async (browser) => {
  const target = targets[browser]
  const { files } = await checkGlob(fileURLToPath(media), { browsers: target ? [target] : undefined, deep: true, ffprobePath: ffprobe, ffmpegPath: ffmpeg })
  return Object.fromEntries(files.map((file) => {
    const rules = file.issues.map((issue) => issue.rule).concat(file.errors.length ? ['unreadable'] : [])
    return [file.file.split(/[\\/]/).pop(), { status: file.status, plays: ['passed', 'concern'].includes(file.status), rules: [...new Set(rules)] }]
  }))
}

const describe = (verdict) => `${verdict.status}${verdict.rules.length ? ` (${verdict.rules.join(', ')})` : ''}`
const seen = (answer) => (plays(answer) ? 'played' : 'did not play')

// Where your answers disagree with playcheck's rules, and what changed since the last run.
const compare = (browser, report, checked, before) => {
  const width = Math.max(...report.results.map((result) => result.file.length))
  const wrong = report.results.filter((result) => checked[result.file] && checked[result.file].plays !== plays(result.answer))
  console.log(`\nPlaycheck's rules vs what you saw in ${browser}${targets[browser] ? '' : ' (not a known target, so all browsers were checked)'}:`)
  wrong.forEach((result) => {
    const verdict = checked[result.file]
    const change = verdict.plays ? 'should be a problem' : 'false alarm, should not be a problem'
    console.log(`  ${result.file.padEnd(width)}  playcheck: ${describe(verdict)}  you: ${seen(result.answer)}  → ${change}`)
  })
  console.log(`  ${report.results.length - wrong.length} of ${report.results.length} answers agree with playcheck.`)
  console.log('Full grid of every browser: results/grid.html')
  const earlier = Object.fromEntries((before?.results || []).map((result) => [result.file, result.answer]))
  const changed = report.results.filter((result) => result.file in earlier && plays(earlier[result.file]) !== plays(result.answer))
  if (before) {
    console.log(`Changed since your last ${browser} run (${(before.recordedAt || '').slice(0, 10)}):`)
    changed.forEach((result) => console.log(`  ${result.file.padEnd(width)}  ${seen(earlier[result.file])} → ${seen(result.answer)}`))
    if (!changed.length) { console.log('  nothing') }
  }
}

// Mobile browsers on this Mac. Each launcher opens the page and returns a description of the device,
// or throws with what to install. The page and answers work exactly as on desktop.
const run = (command, args) => new Promise((resolve, reject) => {
  execFile(command, args, { timeout: 120000 }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stderr: String(stderr) })) : resolve(String(stdout))))
})
const runtimeVersion = (runtime) => (runtime.match(/iOS-([\d-]+)$/)?.[1] || '0').split('-').map(Number)
const newer = (a, b) => { for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) { return (b[i] || 0) - (a[i] || 0) } } return 0 }

// The Simulator shares the Mac's network, so the 127.0.0.1 page works as is.
// Uses a booted simulator if there is one, else the newest iPhone. SIMULATOR=<name or udid> picks one.
const openIos = async (url) => {
  const list = await run('xcrun', ['simctl', 'list', 'devices', 'available', '--json']).catch(() => {
    throw new Error('Could not run xcrun simctl. Install Xcode and an iOS Simulator runtime (Xcode > Settings > Components), or use --lan with a real iPhone.')
  })
  const devices = Object.entries(JSON.parse(list).devices)
    .filter(([runtime]) => runtime.includes('.iOS-'))
    .flatMap(([runtime, items]) => items.map((item) => ({ ...item, version: runtimeVersion(runtime) })))
    .sort((a, b) => newer(a.version, b.version))
  const wanted = process.env.SIMULATOR
  const device = wanted ? devices.find((item) => item.name === wanted || item.udid === wanted) : devices.find((item) => item.state === 'Booted') || devices.find((item) => item.name.startsWith('iPhone'))
  if (!device) { throw new Error(wanted ? `No iOS Simulator named ${wanted}. See: xcrun simctl list devices available` : 'No iOS Simulator found. Add an iOS runtime in Xcode > Settings > Components.') }
  console.log(`Starting ${device.name} (iOS ${device.version.join('.')}) in the iOS Simulator…`)
  await run('xcrun', ['simctl', 'bootstatus', device.udid, '-b'])
  spawn('open', ['-a', 'Simulator'], { stdio: 'ignore' })
  await run('xcrun', ['simctl', 'openurl', device.udid, url])
  return `iOS Simulator: ${device.name}, iOS ${device.version.join('.')}`
}

// adb reverse makes the phone's 127.0.0.1:<port> reach this Mac, over USB or into the emulator, so no Wi-Fi is needed.
// With several devices attached, ANDROID_SERIAL=<serial> picks one (see: adb devices).
const openAndroid = (pkg) => async (url, port) => {
  const list = await run('adb', ['devices']).catch(() => {
    throw new Error('Could not run adb. Install Android Studio (or: brew install --cask android-platform-tools), then start an emulator or plug in a phone with USB debugging on.')
  })
  const serials = list.split('\n').slice(1).map((line) => line.trim().split(/\s+/)).filter(([, state]) => state === 'device').map(([serial]) => serial)
  const serial = process.env.ANDROID_SERIAL || serials[0]
  if (!serial) { throw new Error('No Android device found by adb. Start an emulator (Android Studio > Device Manager, a "Google Play" image has Chrome) or plug in a phone with USB debugging on.') }
  const adb = (...args) => run('adb', ['-s', serial, ...args])
  await adb('reverse', `tcp:${port}`, `tcp:${port}`)
  const prop = async (name) => (await adb('shell', 'getprop', name).catch(() => '')).trim()
  const emulator = serial.startsWith('emulator-') || (await prop('ro.kernel.qemu')) === '1' || (await prop('ro.boot.qemu')) === '1'
  const device = `${emulator ? 'Android emulator' : 'Android device'}: ${await prop('ro.product.model')}, Android ${await prop('ro.build.version.release')}`
  // adb shell joins its arguments into one device shell command, so the URL is quoted.
  const started = await adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, pkg)
  if (/Error/.test(started)) { throw new Error(`Could not open ${pkg} on ${serial}. Is it installed? (An emulator needs a "Google Play" system image for Chrome.)\n${started.trim()}`) }
  return device
}

const launchers = { ios: openIos, 'ios-safari': openIos, android: openAndroid('com.android.chrome'), 'android-chrome': openAndroid('com.android.chrome'), 'android-firefox': openAndroid('org.mozilla.firefox') }

const lanAddress = () => Object.values(networkInterfaces()).flat().find((item) => item && item.family === 'IPv4' && !item.internal)?.address

const serve = async (browser, { lan, sim }) => {
  const port = Number(process.env.PORT || 4180)
  const host = lan ? '0.0.0.0' : '127.0.0.1'
  const types = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.ts': 'video/mp2t', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo', '.ogv': 'video/ogg', '.flv': 'video/x-flv', '.wmv': 'video/x-ms-wmv', '.mpg': 'video/mpeg', '.3gp': 'video/3gpp', '.rm': 'application/vnd.rn-realmedia', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.spx': 'audio/ogg', '.aac': 'audio/aac', '.aiff': 'audio/aiff', '.caf': 'audio/x-caf', '.wma': 'audio/x-ms-wma', '.ac3': 'audio/ac3', '.mp2': 'audio/mpeg', '.amr': 'audio/amr', '.wv': 'audio/wavpack', '.tta': 'audio/x-tta', '.ra': 'audio/x-pn-realaudio' }
  // Samples that generate.js could not build (e.g. no AV1 encoder in this FFmpeg) are skipped, not fatal.
  const hashes = {}
  const missing = []
  for (const { name } of samples) {
    const data = await readFile(new URL(name, media)).catch((error) => { if (error.code !== 'ENOENT') { throw error } })
    if (data) { hashes[name] = createHash('sha256').update(data).digest('hex') } else { missing.push(name) }
  }
  if (!Object.keys(hashes).length) { throw new Error('No samples found. Run: pnpm run files:generate') }
  if (missing.length) { console.warn(`Skipping ${missing.length} sample(s) not built: ${missing.join(', ')}\nRun pnpm run files:generate to see why (its output lists an error per sample).`) }

  // Expected-to-play first, so answers run y, y, y … n, n, n. Ties keep the list order.
  const output = latestFile(browser)
  const before = await readReport(output)
  const answered = Object.fromEntries((before?.results || []).map((result) => [result.file, result.answer]))
  const willPlay = (sample) => (sample.name in answered ? plays(answered[sample.name]) : sample.expect !== 'problem')
  const available = samples.filter((sample) => hashes[sample.name])
  const ordered = [...available.filter(willPlay), ...available.filter((sample) => !willPlay(sample))]
  const names = new Set(ordered.map((sample) => sample.name))
  console.log('Running playcheck --deep on the samples, to compare with your answers…')
  const checked = await verdicts(browser)

  const report = { browser, userAgent: null, recordedAt: new Date().toISOString(), host: { platform: platform(), release: release(), arch: arch() }, answers: { ok: 'picture moved and the tone was heard', problem: 'no picture, no sound, or did not play' }, results: [] }
  let archived = !before
  let reported = false
  process.once('SIGINT', () => {
    if (report.results.length && !reported) { compare(browser, report, checked, before) }
    process.exit(0)
  })
  const save = async () => {
    if (!archived) {
      await mkdir(previous, { recursive: true })
      const stamp = (before.recordedAt || new Date().toISOString()).slice(0, 16).replace(/:/g, '')
      await rename(output, new URL(`${browser}-${stamp}.json`, previous))
      archived = true
    }
    await mkdir(results, { recursive: true })
    report.results.sort((a, b) => [...names].indexOf(a.file) - [...names].indexOf(b.file))
    await writeFile(output, JSON.stringify(report, null, 2) + '\n')
    await writeGrid().catch((error) => console.error(`Could not update results/grid.html: ${error.message}`))
  }

  const respond = async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`)
    if (url.pathname === '/answer' && request.method === 'POST') {
      if (request.headers.origin !== `http://${request.headers.host}`) { response.writeHead(403).end(); return }
      let text = ''
      for await (const chunk of request) {
        text += chunk
        if (text.length > 20000) { response.writeHead(413).end(); return }
      }
      const { file, answer, auto, userAgent } = JSON.parse(text)
      if (!names.has(file) || !answers.includes(answer)) { response.writeHead(400).end(); return }
      report.userAgent = String(userAgent).slice(0, 500)
      const sample = samples.find((item) => item.name === file)
      report.results = report.results.filter((item) => item.file !== file)
      report.results.push({ file, expect: sample.expect, answer, sha256: hashes[file], playcheck: checked[file], auto })
      await save()
      console.log(`${answer.padEnd(8)} ${file}`)
      if (report.results.length === names.size && !reported) {
        reported = true
        compare(browser, report, checked, before)
      }
      response.writeHead(204).end()
      return
    }
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return }
    let data
    let type
    if (url.pathname === '/samples') {
      type = 'application/json'
      data = Buffer.from(JSON.stringify({ browser, samples: ordered.map(({ name, about, expect, audio }) => ({ name, about, expect, audio: Boolean(audio), sha256: hashes[name] })) }))
    } else if (url.pathname === '/' || url.pathname === '/client.js') {
      const name = url.pathname === '/' ? 'index.html' : 'client.js'
      data = await readFile(new URL(`./page/${name}`, import.meta.url))
      type = name.endsWith('.js') ? 'text/javascript' : 'text/html'
    } else if (url.pathname.startsWith('/media/') && names.has(url.pathname.slice(7))) {
      const file = url.pathname.slice(7)
      data = await readFile(new URL(file, media))
      type = types[extname(file)] || 'application/octet-stream'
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
  server.listen(port, host, () => {
    const local = `http://127.0.0.1:${port}/?browser=${browser}`
    console.log(`Checking ${names.size} samples in ${browser}. Answers save to results/${browser}-latest.json`)
    if (lan) {
      const address = lanAddress()
      console.log(`On your phone (same Wi-Fi), open: http://${address || '<this-computer-ip>'}:${port}/?browser=${browser}  (Ctrl+C when done)`)
    } else {
      console.log(`Page: ${local}  (Ctrl+C when done)`)
      if (platform() === 'darwin' && apps[browser]) { spawn('open', ['-a', apps[browser], local], { stdio: 'ignore' }) }
      if (sim && launchers[browser]) {
        launchers[browser](local, port).then((device) => {
          report.device = device
          console.log(`Opened on ${device}`)
        }, (error) => {
          console.error(`${error.message}${error.stderr ? `\n${error.stderr.trim()}` : ''}\nThe server is still running, so you can open the page yourself.`)
        })
      }
    }
  })
}

const args = process.argv.slice(2)
const [argument] = args.filter((item) => !item.startsWith('--'))
if (args.includes('--summary')) {
  await summary()
} else if (/^[a-z][a-z0-9-]{0,30}$/.test(argument || '')) {
  // Mobile names test a real phone on your Wi-Fi unless --sim asks for the simulator or emulator.
  const sim = args.includes('--sim') && Boolean(launchers[argument])
  const lan = args.includes('--lan') || (Boolean(launchers[argument]) && !sim)
  try { await serve(argument, { lan, sim }) } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
} else {
  console.error('usage: pnpm run files:test <safari|chrome|firefox|ios|android|any-name> [--lan] [--sim] | --summary')
  process.exitCode = 1
}
