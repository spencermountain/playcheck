import presentation from './presentation.js'
import structure from './structure.js'

const rules = [
  { id: 'no-media', severity: 'problem', category: 'playback', message: 'No playable audio or video streams.' },
  { id: 'decode-error', severity: 'problem', category: 'playback', message: 'FFmpeg reported errors while reading or decoding the file.' },
  { id: 'codec-support', severity: 'problem', category: 'playback', message: 'Codec is unsupported in a target browser (a concern when support is only partial or unknown).' },
  { id: 'container-support', severity: 'concern', category: 'playback', message: 'Check container and codec combinations.' },
  ...presentation,
  ...structure
]

const listRules = () => rules.map(({ check, evidence, ...rule }) => rule)

export { rules, listRules }
