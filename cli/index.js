#!/usr/bin/env node
import packageInfo from '../package.json' with { type: 'json' }
import { parseArgs } from 'node:util'
import { checkGlob, listRules, loadCompatibility } from '../src/index.js'
import { reporter, usage, help } from './format.js'
import { existsSync } from 'node:fs'

// Machine-specific settings (e.g. FFMPEG_PATH) from the git-ignored .env, if present. Shell variables win.
const localEnv = new URL('../.env', import.meta.url)
if (existsSync(localEnv)) { process.loadEnvFile(localEnv) }

const main = async () => {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    version: { type: 'boolean' }, json: { type: 'boolean' }, audio: { type: 'boolean' }, video: { type: 'boolean' },
    // --quiet is now the default; still accepted so older scripts keep working.
    help: { type: 'boolean', short: 'h' }, quiet: { type: 'boolean', short: 'q' }, verbose: { type: 'boolean', short: 'v' }, deep: { type: 'boolean' }, overrides: { type: 'string' },
    os: { type: 'string' }, browsers: { type: 'string' }, browser: { type: 'string' }, concurrency: { type: 'string', default: '4' }, ffprobe: { type: 'string' }, 'fail-on': { type: 'string', default: 'problem' }
  } })
  const color = Boolean(process.stdout.isTTY) && !('NO_COLOR' in process.env)
  if (values.version) {
    console.log(values.json ? JSON.stringify({ name: packageInfo.name, version: packageInfo.version }) : packageInfo.version)
    return
  }
  if (values.help) {
    const browsers = Object.keys((await loadCompatibility(values.overrides)).browsers)
    console.log(values.json ? JSON.stringify(usage(browsers), null, 2) : help(packageInfo, browsers, { color }))
    return
  }
  if (positionals.length === 1 && ['rules', 'support'].includes(positionals[0])) {
    const result = positionals[0] === 'rules' ? listRules() : await loadCompatibility(values.overrides)
    if (values.json) { console.log(JSON.stringify(result, null, 2)) }
    else if (Array.isArray(result)) { console.log(result.map((rule) => `${rule.severity.padEnd(7)} ${rule.id}: ${rule.message}`).join('\n')) }
    else {
      console.log(`Compatibility snapshot: ${result.generatedAt}`)
      console.log(Object.entries(result.browsers).map(([key, browser]) => `${key} ${browser.version}`).join(', '))
      result.rules.forEach((rule) => console.log(`Override ${rule.capability}/${rule.browser} ${JSON.stringify(rule.match)}: ${rule.status} (${rule.verifiedAt})`))
      Object.entries(result.features).forEach(([feature, browsers]) => console.log(`${feature}: ${Object.entries(browsers).map(([browser, support]) => `${browser} ${support.status}`).join(', ')}`))
    }
    return
  }
  if (!positionals.length) { throw new Error('Provide a file, directory, or glob. Use --help for usage.') }
  if (values.audio && values.video) { throw new Error('Choose either --audio or --video') }
  // error and warning are the pre-0.2 names, kept as aliases.
  const failOn = { error: 'problem', warning: 'concern' }[values['fail-on']] || values['fail-on']
  if (!['problem', 'concern'].includes(failOn)) { throw new Error('--fail-on must be problem or concern') }
  let kind = 'all'
  if (values.audio) { kind = 'audio' }
  if (values.video) { kind = 'video' }
  const concurrency = Number(values.concurrency)
  if (!Number.isInteger(concurrency) || concurrency < 1) { throw new Error('--concurrency must be a positive integer') }
  // --browser is an alias; both flags may be given and are merged.
  const browsers = [values.browsers, values.browser].filter(Boolean).join(',').split(',').filter(Boolean)
  const options = { kind, concurrency, os: values.os, overrides: values.overrides, browsers: browsers.length ? browsers : undefined, ffprobePath: values.ffprobe, deep: values.deep }
  let report
  if (values.json) {
    report = await checkGlob(positionals, options)
    console.log(JSON.stringify(report, null, 2))
  } else {
    const progress = reporter(process.stdout, { color, verbose: values.verbose })
    // Restore the cursor if interrupted mid-spinner.
    process.once('SIGINT', () => { progress.done(); process.exit(130) })
    try {
      report = await checkGlob(positionals, { ...options, onStart: progress.start, onResult: progress.result })
    } catch (error) {
      progress.done()
      throw error
    }
    progress.done(report.files)
  }
  if (report.files.some((file) => file.errors.length)) { process.exitCode = 2 }
  else if (report.files.some((file) => file.issues.some((issue) => issue.severity === 'problem' || (failOn === 'concern' && issue.severity === 'concern')))) { process.exitCode = 1 }
}

try { await main() } catch (error) {
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ status: 'error', errors: [{ message: error.message }] })) }
  else { console.error(error.message) }
  process.exitCode = 2
}
