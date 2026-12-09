// Entry point: generates the manual playback samples in tests/samples/.
// Existing files are kept; delete one (or the folder) to regenerate it.
// usage: pnpm run files:generate   (node scripts/files/generate.js)
import { mkdir, stat, rm, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import samples, { encode } from './samples.js'

const directory = fileURLToPath(new URL('../../tests/samples/', import.meta.url))
await mkdir(directory, { recursive: true })
const results = []
for (const sample of samples) {
  const file = join(directory, sample.name)
  const existing = await stat(file).catch((error) => { if (error.code !== 'ENOENT') { throw error } })
  if (existing) {
    results.push({ file: sample.name, status: 'skipped' })
    continue
  }
  try {
    let note
    if (sample.build) { note = await sample.build(file) } else { encode(sample.args, file) }
    const { size } = await stat(file)
    results.push({ file: sample.name, status: 'created', bytes: size, ...(note && { note }) })
  } catch (error) {
    await rm(file, { force: true })
    results.push({ file: sample.name, status: 'error', message: error.message })
  }
}
console.log(JSON.stringify(results, null, 2))
// Files left over from samples that were removed from the list; files:test ignores them.
const names = new Set(samples.map((sample) => sample.name))
const unused = (await readdir(directory)).filter((name) => !name.startsWith('.') && !names.has(name))
if (unused.length) { console.log(`Not in the sample list any more (safe to delete): ${unused.join(', ')}`) }
if (results.some((result) => result.status === 'error')) { process.exitCode = 2 }
