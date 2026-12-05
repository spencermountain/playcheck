import { spawn } from 'node:child_process'
import { basename, dirname, join } from 'node:path'

const ffprobePath = (options) => options.ffprobePath || process.env.FFPROBE_PATH || 'ffprobe'
// FFmpeg is assumed to sit beside a custom FFprobe binary.
const ffmpegPath = (options) => {
  if (options.ffmpegPath || process.env.FFMPEG_PATH) { return options.ffmpegPath || process.env.FFMPEG_PATH }
  if (options.ffprobePath && basename(options.ffprobePath).startsWith('ffprobe')) {
    return join(dirname(options.ffprobePath), basename(options.ffprobePath).replace('ffprobe', 'ffmpeg'))
  }
  return 'ffmpeg'
}

// FFmpeg logs as "[h264 @ 0x55d…] mmco: unref short failure". With -v error, every line
// is an error, and these still appear when the tool exits 0. Repeats are counted, not listed.
const parseDiagnostics = (stderr) => {
  const found = new Map()
  let previous
  String(stderr).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach((line) => {
    const match = line.match(/^\[([^\s@\]]+)[^\]]*@ 0x[0-9a-f]+\]\s*(.*)$/i)
    const source = match ? match[1] : null
    const message = (match ? match[2] : line).trim()
    if (!message) { return }
    // FFmpeg collapses repeats as "Last message repeated N times"; add them to the line before.
    const repeated = !match && message.match(/^Last message repeated (\d+) times?$/)
    if (repeated) {
      if (previous) { previous.count += Number(repeated[1]) }
      return
    }
    const key = `${source}\u0000${message}`
    if (found.has(key)) { found.get(key).count += 1 } else { found.set(key, { source, message, count: 1 }) }
    previous = found.get(key)
  })
  return [...found.values()]
}

const run = (executable, args, { name, timeout, maxStdout = 4 * 1024 * 1024 }) => new Promise((resolve, reject) => {
  const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let stdout = ''
  let stderr = ''
  let failure
  const stop = (message) => {
    failure ||= new Error(message)
    child.kill('SIGKILL')
  }
  const timer = setTimeout(() => stop(`${name} timed out`), timeout)
  child.stdout.on('data', (chunk) => {
    if (stdout.length + chunk.length > maxStdout) {
      stop(`${name} output exceeded ${maxStdout / 1024 / 1024} MiB`)
      return
    }
    stdout += chunk
  })
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8192) })
  child.on('error', (error) => {
    clearTimeout(timer)
    reject(new Error(`Cannot run ${name} (${executable}): ${error.message}`))
  })
  child.on('close', (code) => {
    clearTimeout(timer)
    if (failure || code !== 0) {
      reject(failure || new Error(stderr.trim() || `${name} exited with code ${code}`))
      return
    }
    resolve({ stdout, stderr })
  })
})

// Resolves FFprobe's JSON, plus `diagnostics`: errors FFprobe logged while reading the
// file and decoding its first frames.
const probe = async (file, options = {}) => {
  const args = ['-v', 'error', '-show_error', '-show_format', '-show_streams', '-of', 'json', file]
  const { stdout, stderr } = await run(ffprobePath(options), args, { name: 'FFprobe', timeout: options.timeout ?? 30000 })
  let metadata
  try {
    metadata = JSON.parse(stdout)
  } catch {
    throw new Error('FFprobe returned invalid JSON')
  }
  return { ...metadata, diagnostics: parseDiagnostics(stderr) }
}

// Decodes every audio and video frame (slow), returning any errors FFmpeg logged.
const decode = async (file, options = {}) => {
  const args = ['-nostdin', '-v', 'error', '-i', file, '-map', '0:v?', '-map', '0:a?', '-f', 'null', '-']
  const { stderr } = await run(ffmpegPath(options), args, { name: 'FFmpeg decode', timeout: options.decodeTimeout ?? 10 * 60 * 1000 })
  // Lines from the "null" output muxer (e.g. non-monotonic dts) are about the throwaway
  // output, not the input file.
  return parseDiagnostics(stderr).filter((item) => item.source !== 'null')
}

// Confirms a tool can run at all, so a missing install fails once rather than once per file.
const ensure = (executable, name) => new Promise((resolve, reject) => {
  const child = spawn(executable, ['-version'], { stdio: 'ignore', windowsHide: true })
  child.on('error', () => reject(new Error(`${name} not found (${executable}). Install FFmpeg (macOS: brew install ffmpeg, Debian/Ubuntu: sudo apt install ffmpeg) or set ${name.toUpperCase()}_PATH.`)))
  child.on('close', resolve)
})
const ensureProbe = async (options = {}) => {
  await ensure(ffprobePath(options), 'FFprobe')
  if (options.deep) { await ensure(ffmpegPath(options), 'FFmpeg') }
}

export { ensureProbe, decode, parseDiagnostics }
export default probe
