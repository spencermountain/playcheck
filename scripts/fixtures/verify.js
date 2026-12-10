import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { checkGlob, loadCompatibility, listRules } from '../../src/index.js'
import analyze from '../../src/analyze.js'
import expectations from '../../tests/fixtures/expectations.json' with { type: 'json' }

// Machine-specific settings (e.g. FFMPEG_PATH) from the git-ignored .env, if present. Shell variables win.
const localEnv = new URL('../../.env', import.meta.url)
if (existsSync(localEnv)) { process.loadEnvFile(localEnv) }

const directory = fileURLToPath(new URL('../../tests/fixtures/', import.meta.url))
const output = await mkdtemp(join(tmpdir(), 'playcheck-fixes-'))
// Safari is included so Safari-only rules (hevc-sample-entry) are exercised.
const options = { browsers: ['chrome', 'safari'] }
const results = new Map()
const inspect = async (name) => {
  if (!results.has(name)) { results.set(name, (await checkGlob(join(directory, name), options)).files[0]) }
  const result = results.get(name)
  assert.equal(result.errors.length, 0, `${name}: inspection failed`)
  return result
}
const checked = new Set()
for (const { rule, fail, pass } of expectations) {
  const failure = await inspect(fail)
  const success = await inspect(pass)
  const issue = failure.issues.find((item) => item.rule === rule)
  assert.ok(issue, `${fail} should trigger ${rule}`)
  assert.ok(!success.issues.some((item) => item.rule === rule), `${pass} should clear ${rule}`)
  checked.add(rule)
  if (issue.fix) {
    const args = [...issue.fix.args]
    args[args.length - 1] = join(output, `${rule}.mp4`)
    const converted = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', args, { encoding: 'utf8' })
    assert.equal(converted.status, 0, converted.stderr)
    const fixed = (await checkGlob(args.at(-1), options)).files[0]
    assert.equal(fixed.errors.length, 0)
    assert.ok(!fixed.issues.some((item) => item.rule === rule), `Fix should clear ${rule}`)
  }
}
// HE-AAC encoding is not available on every FFmpeg build; model its metadata explicitly.
const compatibility = await loadCompatibility()
const metadata = { format: { format_name: 'aac' }, streams: [{ index: 0, codec_type: 'audio', codec_name: 'aac', profile: 'HE-AAC' }] }
assert.ok(analyze(metadata, { compatibility, ...options }).issues.some((item) => item.rule === 'aac-profile'))
metadata.streams[0].profile = 'LC'
assert.ok(!analyze(metadata, { compatibility, ...options }).issues.some((item) => item.rule === 'aac-profile'))
checked.add('aac-profile')
assert.ok(analyze({ streams: [] }, { compatibility, ...options }).issues.some((item) => item.severity === 'problem' && item.rule === 'no-media'))
assert.ok(!analyze(metadata, { compatibility, ...options }).issues.some((item) => item.rule === 'no-media'))
checked.add('no-media')
// FFmpeg's error output varies by build; model a decoder error explicitly.
const corrupt = { format: { format_name: 'mpegts' }, streams: [{ index: 0, codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' }], diagnostics: [{ source: 'h264', message: 'mmco: unref short failure', count: 1 }] }
assert.ok(analyze(corrupt, { compatibility, ...options }).issues.some((item) => item.severity === 'problem' && item.rule === 'decode-error'))
assert.ok(!analyze({ ...corrupt, diagnostics: [] }, { compatibility, ...options }).issues.some((item) => item.rule === 'decode-error'))
checked.add('decode-error')
assert.deepEqual([...checked].sort(), listRules().map((rule) => rule.id).sort())
console.log(JSON.stringify({ status: 'passed', rules: checked.size, mediaFiles: results.size, metadataOnly: ['aac-profile', 'no-media', 'decode-error'], fixes: 'All suggestions in media expectations verified' }, null, 2))
