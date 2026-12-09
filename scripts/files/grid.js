// Entry point: builds results/grid.html, a browser × sample grid of the manual playback answers,
// next to playcheck's own verdicts and the codec-support data it assumes.
// usage: pnpm run files:grid   (files:test also rebuilds it after every saved answer)
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import samples from './samples.js'

const results = new URL('../../results/', import.meta.url)
const compatFile = new URL('../../src/compat/latest.json', import.meta.url)
// Older results used other words; 'concern' and 'played' both mean it played.
const legacy = { played: 'ok', concern: 'ok', failed: 'problem' }
const plays = (value) => (legacy[value] || value) !== 'problem'

const escape = (text) => String(text ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])
const groups = [
  ['Expected to play', (sample) => !sample.audio && sample.expect === 'ok'],
  ['Expected to play, with a note', (sample) => !sample.audio && sample.expect === 'concern'],
  ['Expected to fail somewhere', (sample) => !sample.audio && sample.expect === 'problem'],
  ['Audio files', (sample) => sample.audio]
]

const loadReports = async () => {
  const files = (await readdir(results).catch(() => [])).filter((file) => file.endsWith('-latest.json')).sort()
  return Promise.all(files.map(async (file) => JSON.parse(await readFile(new URL(file, results), 'utf8'))))
}

// One cell: what you saw, flagged when playcheck predicted the opposite.
const cell = (sample, result) => {
  if (!result) { return '<td class="untested" title="not tested">–</td>' }
  const played = plays(result.answer)
  // Runs since the verdicts were added store playcheck's call; older ones fall back to `expect`.
  const predicted = result.playcheck ? result.playcheck.plays : sample.expect !== 'problem'
  const verdict = result.playcheck ? `playcheck: ${result.playcheck.status}${result.playcheck.rules.length ? ` (${result.playcheck.rules.join(', ')})` : ''}` : `expected: ${sample.expect}`
  const differs = played !== predicted
  const title = `${played ? 'played' : 'did not play'}; ${verdict}${differs ? ' (disagrees)' : ''}`
  return `<td class="${played ? 'played' : 'failed'}${differs ? ' differs' : ''}" title="${escape(title)}">${played ? '✓' : '✗'}${differs ? '<sup>!</sup>' : ''}</td>`
}

const render = (reports, compat) => {
  const browsers = reports.map((report) => report.browser)
  const byBrowser = Object.fromEntries(reports.map((report) => [report.browser, Object.fromEntries(report.results.map((result) => [result.file, result]))]))
  const head = `<tr><th>sample</th><th>sample label</th>${browsers.map((browser) => `<th>${escape(browser)}</th>`).join('')}</tr>`
  const body = groups.map(([label, test]) => {
    const rows = samples.filter(test).map((sample) => `<tr><td class="name" title="${escape(sample.about)}">${escape(sample.name)}</td><td class="expect">${sample.expect}</td>${browsers.map((browser) => cell(sample, byBrowser[browser][sample.name])).join('')}</tr>`)
    return `<tr class="group"><th colspan="${browsers.length + 2}">${label}</th></tr>${rows.join('')}`
  }).join('')
  const totals = browsers.map((browser) => {
    const answered = Object.values(byBrowser[browser])
    const differs = answered.filter((result) => {
      const sample = samples.find((item) => item.name === result.file)
      return sample && plays(result.answer) !== (result.playcheck ? result.playcheck.plays : sample.expect !== 'problem')
    }).length
    return `<td>${answered.length} tested<br>${differs} disagree</td>`
  }).join('')
  const runs = reports.map((report) => `<li><b>${escape(report.browser)}</b>: ${escape((report.recordedAt || '').slice(0, 10))} · ${escape(report.userAgent || 'unknown browser')}</li>`).join('')

  const targets = Object.keys(compat.browsers)
  const compatHead = `<tr><th>codec / container</th>${targets.map((target) => `<th>${escape(compat.browsers[target].name)} ${escape(compat.browsers[target].version)}</th>`).join('')}</tr>`
  const compatRows = Object.entries(compat.features).map(([feature, support]) => `<tr><td class="name">${escape(feature)}</td>${targets.map((target) => {
    const status = support[target]?.status || 'unknown'
    return `<td class="${status}" title="${escape(support[target]?.note || status)}">${status}</td>`
  }).join('')}</tr>`).join('')

  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Playcheck support grid</title>
<style>
body{font:14px system-ui;margin:24px;color:#222}
table{border-collapse:collapse;margin:12px 0 28px}
th,td{border:1px solid #ddd;padding:4px 8px;text-align:center}
td.name{text-align:left;font-family:ui-monospace,monospace}
td.expect{color:#666}
tr.group th{text-align:left;background:#f4f4f4}
.played{background:#e3f6e8;color:#185}.failed{background:#fbe5e5;color:#a22}.untested{color:#aaa}
.differs{outline:2px solid #e8a400;outline-offset:-2px;font-weight:700}
.supported{background:#e3f6e8}.conditional{background:#fff4d6}.unsupported{background:#fbe5e5}.unknown{color:#888}
.key span{display:inline-block;padding:2px 8px;margin-right:6px;border:1px solid #ddd}
</style>
<h1>Playcheck support grid</h1>
<p>Built ${escape(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC from <code>results/*-latest.json</code>. Hover a cell for details.</p>
<p class="key"><span class="played">✓ played</span><span class="failed">✗ did not play</span><span class="untested">– not tested</span><span class="differs">! playcheck's own verdict for this browser said the opposite</span></p>
<h2>Manual playback results</h2>
${browsers.length ? `<ul>${runs}</ul><table>${head}${body}<tr><th colspan="2">totals</th>${totals}</tr></table>` : '<p>No results yet. Run <code>pnpm files:test &lt;browser&gt;</code>.</p>'}
<h2>Codec support playcheck assumes</h2>
<p>From <code>src/compat/latest.json</code> (caniuse). Codecs not listed here are treated as "unknown", so they can only ever be a concern.</p>
<table>${compatHead}${compatRows}</table>
</html>
`
}

const writeGrid = async () => {
  const compat = JSON.parse(await readFile(compatFile, 'utf8'))
  const html = render(await loadReports(), compat)
  await mkdir(results, { recursive: true })
  const output = new URL('grid.html', results)
  await writeFile(output, html)
  return fileURLToPath(output)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(`Wrote ${await writeGrid()}`)
}

export { writeGrid }
