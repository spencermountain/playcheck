import inputs from './inputs.js'
import { configure, checkFile } from './check.js'
import { severities, summarize } from './_lib.js'
import { ensureProbe } from './probe.js'
import { listRules } from './checks/index.js'
import loadCompatibility from './compat/index.js'

const checkAudio = async (file, options = {}) => checkFile(file, 'audio', options, await configure(options))
const checkVideo = async (file, options = {}) => checkFile(file, 'video', options, await configure(options))

const checkGlob = async (input, options = {}) => {
  const kind = options.kind || 'all'
  if (!['all', 'audio', 'video'].includes(kind)) { throw new Error('kind must be all, audio, or video') }
  const concurrency = options.concurrency ?? 4
  if (!Number.isInteger(concurrency) || concurrency < 1) { throw new Error('concurrency must be a positive integer') }
  const config = await configure(options)
  const discovered = await inputs(input)
  if (discovered.files.length) { await ensureProbe(options) }
  const files = discovered.errors.map((error) => ({ file: error.file, ...config.details, ...summarize([], [error]) }))
  // Optional progress hooks: onStart gets the sorted file list, then onResult fires once
  // per file in that order, with null for files filtered out by kind.
  files.forEach((result) => options.onResult?.(result))
  options.onStart?.(discovered.files)
  const results = []
  let next = 0
  let flushed = 0
  const flush = () => {
    while (results[flushed]) {
      const result = results[flushed++]
      const included = kind === 'all' || result.kind === kind || result.errors.length || !result.streams?.length
      if (included) { files.push(result) }
      options.onResult?.(included ? result : null)
    }
  }
  const worker = async () => {
    while (next < discovered.files.length) {
      const index = next++
      results[index] = await checkFile(discovered.files[index], 'all', options, config)
      flush()
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, discovered.files.length) }, worker))
  if (!files.length) { throw new Error(`No ${kind} files found`) }
  return { files }
}

export { checkAudio, checkVideo, checkGlob, listRules, loadCompatibility, severities }
