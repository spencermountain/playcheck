// Entry point: generates the manual playback samples in tests/samples/.
// Existing files are kept; delete one (or the folder) to regenerate it.
// usage: pnpm run files:generate   (node scripts/files/generate.js)
import { mkdir, stat, rm, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import samples, { encode } from './samples.js'

// A spinner on the file being made, then ✔ created, – skipped, ✖ error. Plain lines when piped.
const tty = Boolean(process.stdout.isTTY)
const color = tty && !('NO_COLOR' in process.env)
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
const green = paint(32)
const yellow = paint(33)
const red = paint(31)
const dim = paint(2)
const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
const spin = (name) => {
  if (!tty) { return () => {} }
  let frame = 0
  const draw = () => process.stdout.write(`\r\x1b[K${frames[frame++ % frames.length]} ${name}`)
  draw()
  const timer = setInterval(draw, 80)
  return () => { clearInterval(timer); process.stdout.write('\r\x1b[K') }
}
const size = (bytes) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`)

const directory = fileURLToPath(new URL('../../tests/samples/', import.meta.url))
await mkdir(directory, { recursive: true })
const counts = { created: 0, skipped: 0, error: 0 }
for (const sample of samples) {
  const file = join(directory, sample.name)
  const existing = await stat(file).catch((error) => { if (error.code !== 'ENOENT') { throw error } })
  if (existing) {
    counts.skipped++
    console.log(`${yellow('–')} ${dim(sample.name)}`)
    continue
  }
  const stop = spin(sample.name)
  try {
    let note
    if (sample.build) { note = await sample.build(file) } else { await encode(sample.args, file) }
    const { size: bytes } = await stat(file)
    stop()
    counts.created++
    console.log(`${green('✔')} ${sample.name} ${dim([size(bytes), note].filter(Boolean).join(', '))}`)
  } catch (error) {
    stop()
    await rm(file, { force: true })
    counts.error++
    console.log(`${red('✖')} ${sample.name}\n  ${red(error.message.split('\n').join('\n  '))}`)
  }
}
console.log(`\n${green(`${counts.created} created`)}, ${yellow(`${counts.skipped} skipped`)}, ${(counts.error ? red : dim)(`${counts.error} failed`)}`)
// Files left over from samples that were removed from the list; files:test ignores them.
const names = new Set(samples.map((sample) => sample.name))
const unused = (await readdir(directory)).filter((name) => !name.startsWith('.') && !names.has(name))
if (unused.length) { console.log(`Not in the sample list any more (safe to delete): ${unused.join(', ')}`) }
if (counts.error) { process.exitCode = 2 }
