// Entry point: builds src/compat/tested.json, the real-browser evidence the CLI grid uses for
// chrome, firefox, safari and ios, from your answers in results/*-latest.json.
// usage: node scripts/files/tested.js   (re-run after files:test; needs the samples in tests/samples)
//
// Each sample is reduced to its tracks (see src/compat/tested.js). Per browser:
// - every track of a sample that played is marked "plays";
// - when a sample did not play and exactly one of its tracks is not already known to play,
//   that track is marked "fails". Failures with no single suspect are left out.
// Samples changed since they were tested (different sha256) are skipped.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ffmpeg, ffprobe } from './samples.js'
import { checkGlob } from '../../src/index.js'
import { trackKeys } from '../../src/compat/tested.js'

const results = new URL('../../results/', import.meta.url)
const media = new URL('../../tests/samples/', import.meta.url)
const output = new URL('../../src/compat/tested.json', import.meta.url)
// Result file browser names, mapped to playcheck's compatibility targets.
const targets = { chrome: 'chrome', firefox: 'firefox', safari: 'safari', edge: 'edge', ios: 'ios_saf', 'ios-safari': 'ios_saf', android: 'and_chr', 'android-chrome': 'and_chr', 'android-firefox': 'and_ff' }
// Older results used other words; 'concern' and 'played' both mean it played.
const legacy = { played: 'ok', concern: 'ok', failed: 'problem' }
const plays = (answer) => (legacy[answer] || answer) !== 'problem'

const build = async () => {
  const names = (await readdir(results)).filter((name) => name.endsWith('-latest.json')).sort()
  const reports = await Promise.all(names.map(async (name) => JSON.parse(await readFile(new URL(name, results), 'utf8'))))
  const { files } = await checkGlob(fileURLToPath(media), { ffprobePath: ffprobe, ffmpegPath: ffmpeg })
  const samples = {}
  for (const file of files) {
    if (file.errors.length || !file.streams?.length) { continue }
    const hash = createHash('sha256').update(await readFile(file.file)).digest('hex')
    samples[basename(file.file)] = { keys: [...new Set(trackKeys(file))], hash }
  }
  const tracks = {}
  const browsers = {}
  const skipped = []
  for (const report of reports) {
    const target = targets[report.browser]
    if (!target) { console.log(`Skipping ${report.browser}: not a known browser`); continue }
    browsers[target] = { name: report.browser, recordedAt: report.recordedAt, userAgent: report.userAgent, host: report.host }
    const answered = report.results.filter((result) => samples[result.file] && result.answer)
    answered.filter((result) => result.sha256 && result.sha256 !== samples[result.file].hash).forEach((result) => skipped.push(`${report.browser}/${result.file}`))
    const usable = answered.filter((result) => !result.sha256 || result.sha256 === samples[result.file].hash)
    const mark = (key, status, sample) => { (tracks[key] ||= {})[target] = { status, sample } }
    usable.filter((result) => plays(result.answer)).forEach((result) => samples[result.file].keys.forEach((key) => mark(key, 'plays', result.file)))
    usable.filter((result) => !plays(result.answer)).forEach((result) => {
      const suspects = samples[result.file].keys.filter((key) => tracks[key]?.[target]?.status !== 'plays')
      if (suspects.length === 1 && !tracks[suspects[0]]?.[target]) { mark(suspects[0], 'fails', result.file) }
    })
  }
  const sorted = Object.fromEntries(Object.keys(tracks).sort().map((key) => [key, tracks[key]]))
  await writeFile(output, JSON.stringify({ generatedAt: new Date().toISOString(), source: 'results/*-latest.json', browsers, tracks: sorted }, null, 2) + '\n')
  if (skipped.length) { console.log(`Skipped ${skipped.length} answers for samples changed since testing: ${skipped.join(', ')}`) }
  const count = (status) => Object.values(tracks).flatMap((entry) => Object.values(entry)).filter((item) => item.status === status).length
  console.log(`Wrote ${fileURLToPath(output)}: ${Object.keys(tracks).length} tracks, ${count('plays')} plays, ${count('fails')} fails, from ${Object.keys(browsers).join(', ')}`)
}

await build()
