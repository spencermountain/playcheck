import presentation from './checks/presentation.js'
import resolveSupport from './compat/resolve.js'
import containerConcern, { identifyContainer } from './checks/container.js'
import structureRules from './checks/structure.js'
import { summarize, suggestion } from './_lib.js'

const aliases = { libopus: 'opus' }
// e.g. "unsupported in firefox, conditional in chrome, edge +3"
const describeGaps = (support) => {
  const groups = Object.groupBy(Object.keys(support).filter((browser) => support[browser].status !== 'supported'), (browser) => support[browser].status)
  return ['unsupported', 'conditional', 'unknown'].filter((status) => groups[status]).map((status) => {
    const names = groups[status]
    if (names.length === Object.keys(support).length && names.length > 1) { return `${status} in all browsers` }
    let more = ''
    if (names.length > 2) { more = ` +${names.length - 2}` }
    return `${status} in ${names.slice(0, 2).join(', ')}${more}`
  }).join('; ')
}
// Decoder messages FFmpeg recovers from, where real browsers still play the file.
// - H.264 using more reference frames than its SPS declares: the decoder drops the oldest
//   one and carries on ("number of reference frames (0+5) exceeds max (4; probably corrupt input), discarding one").
const tolerated = [/^number of reference frames \(\d+\+\d+\) exceeds max/]

const analyze = (metadata, { compatibility, browsers, file, structure, os } = {}) => {
  const streams = (metadata.streams || []).filter((stream) => ['audio', 'video'].includes(stream.codec_type) && !stream.disposition?.attached_pic)
  const kind = streams.some((stream) => stream.codec_type === 'video') ? 'video' : 'audio'
  const containerType = identifyContainer(metadata, structure)
  const context = (stream) => ({ container: containerType, codec: stream.codec_name, profile: stream.profile, tag: stream.codec_tag_string, pixelFormat: stream.pix_fmt, os })
  const issues = []
  const assessments = streams.map((stream) => {
    let capability = aliases[stream.codec_name] || stream.codec_name
    if (metadata.format?.format_name === 'wav' && ['pcm_u8', 'pcm_s16le'].includes(stream.codec_name)) { capability = 'wav' }
    const support = Object.fromEntries(browsers.map((browser) => [browser, resolveSupport(compatibility, capability, browser, context(stream))]))
    return { capability, stream: stream.index, support }
  })
  const add = (rule, severity, message, extra = {}) => issues.push({ rule, severity, message, file, ...extra })
  const assess = (stream, assessment) => {
    const { support } = assessment
    const values = Object.values(support)
    if (values.some((entry) => entry.status !== 'supported')) {
      // Only fail when every track of this type is unsupported in the same browser.
      const alternatives = assessments.filter((item, index) => streams[index].codec_type === stream.codec_type)
      const unsupported = browsers.some((browser) => alternatives.every((item) => item.support[browser].status === 'unsupported'))
      let severity = 'concern'
      if (unsupported) { severity = 'problem' }
      add('codec-support', severity, `${stream.codec_name}: ${describeGaps(support)}.`, { stream: stream.index, evidence: { codec: stream.codec_name, profile: stream.profile }, support })
    }
  }
  if (!streams.length) { add('no-media', 'problem', 'No playable audio or video streams.') }
  // Lines logged by the demuxer (named like the format, e.g. "mov,mp4,m4a,3gp,3g2,mj2") are
  // about container metadata, such as a missing QuickTime chapter track, not decoding.
  // Damaged containers are caught by the structure checks or fail to probe at all.
  // Some decoder messages are recoverable, and browsers play these files normally (see `tolerated`).
  const demuxer = metadata.format?.format_name
  const diagnostics = (metadata.diagnostics || []).filter((item) => item.source !== demuxer && !tolerated.some((pattern) => pattern.test(item.message)))
  if (diagnostics.length) {
    const total = diagnostics.reduce((sum, item) => sum + item.count, 0)
    const first = diagnostics[0]
    let more = ''
    if (total > 1) { more = ` (+${total - 1} more)` }
    add('decode-error', 'problem', `${first.source ? `${first.source}: ` : ''}${first.message}${more}`, { evidence: { errors: diagnostics.slice(0, 20), total } })
  }
  streams.forEach((stream, index) => {
    assess(stream, assessments[index])
    presentation.forEach((rule) => {
      // Rules that only concern certain browsers are skipped when none of them are targeted.
      if (rule.browsers && !rule.browsers.some((browser) => browsers.includes(browser))) { return }
      if (rule.check(stream, containerType)) {
        const support = Object.fromEntries(browsers.map((browser) => [browser, resolveSupport(compatibility, rule.id, browser, context(stream))]))
        if (Object.values(support).every((entry) => entry.status === 'supported')) { return }
        add(rule.id, rule.severity, rule.message, {
          stream: stream.index, category: rule.category, evidence: rule.evidence(stream),
          support,
          fix: suggestion(rule.fix, file, streams, stream)
        })
      }
    })
  })
  const container = containerConcern(metadata, streams, structure)
  if (container) {
    add('container-support', 'concern', container.message, {
      evidence: container.evidence,
      support: Object.fromEntries(browsers.map((browser) => [browser, { status: 'unknown' }]))
    })
  }
  if (structure && !structure.container) {
    structureRules.forEach((rule) => {
      if (rule.check(structure)) {
        add(rule.id, rule.severity, rule.message, {
          category: rule.category, evidence: structure,
          support: Object.fromEntries(browsers.map((browser) => [browser, { status: 'conditional', note: 'File structure or delivery concern shared across browsers.' }])),
          fix: suggestion(rule.fix, file, streams)
        })
      }
    })
  }
  return { kind, container: containerType, structure, streams, format: metadata.format || {}, assessments, ...summarize(issues) }
}

export default analyze
