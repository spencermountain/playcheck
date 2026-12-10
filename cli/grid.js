// The default CLI view: one row per file, one column per browser.
// ✔ plays, ✘ won't play, - no data (playcheck can't tell for this browser).
//
// Verdicts come from playcheck's own per-browser analysis, which reads the caniuse snapshot in
// src/compat/latest.json plus any overrides, and for chrome, firefox, safari and ios, on what those browsers
// did with playcheck's test samples (src/compat/tested.json, built from results/*-latest.json).
import { testedPlayback, testedTrack, testedContainer } from '../src/compat/tested.js'

// Column names, mapped to playcheck's compatibility targets. These are the default columns.
const columns = { chrome: 'chrome', firefox: 'firefox', safari: 'safari', edge: 'edge', ios: 'ios_saf', android: 'and_chr' }
// Other spellings people may type, including the compatibility target names themselves.
const aliases = { 'ios-safari': 'ios', ios_saf: 'ios', 'android-chrome': 'android', and_chr: 'android' }

// Turns --browsers input into [{ name, target }]. Unknown compatibility targets (e.g. and_ff) pass through as-is.
const pickBrowsers = (requested, known) => {
  const names = requested?.length ? requested : Object.keys(columns)
  const picked = names.map((input) => {
    const name = aliases[input.trim().toLowerCase()] || input.trim().toLowerCase()
    const target = columns[name] || name
    if (!known.includes(target)) { throw new Error(`Unknown browser: ${input}. Use ${Object.keys(columns).join(', ')}`) }
    return { name, target }
  })
  return picked.filter((browser, index) => picked.findIndex((item) => item.name === browser.name) === index)
}

// Text-style marks, one column wide in every terminal (unlike the emoji ✅ and ❌).
const marks = { plays: '✔', fails: '✘', unknown: '-' }

// Codec-support problems from the caniuse data: every track of one type (audio or video) unsupported here.
const unsupported = (file, target) => {
  const streams = file.streams || []
  const assessments = file.assessments || []
  return [...new Set(streams.map((stream) => stream.codec_type))].some((type) => {
    const tracks = assessments.filter((item) => streams.find((stream) => stream.index === item.stream)?.codec_type === type)
    return tracks.length && tracks.every((item) => item.support[target]?.status === 'unsupported')
  })
}

// plays, fails or unknown for one browser target:
// 1. unreadable files, and problems with the file itself (decode errors, broken MP4, no media), fail everywhere;
// 2. each track then takes what real browsers did with samples that had the same track in the same
//    container (src/compat/tested.json), or else the caniuse data for its codec;
// 3. a tested ✘ on any track fails the file, and so does a codec caniuse marks unsupported;
// 4. it's unknown if any track has no data, or the container/codec combination is unverified and
//    no sample in this container was tested in this browser (e.g. MKV in Safari).
const verdict = (file, target, data) => {
  if (file.errors.length) { return 'fails' }
  const broken = file.issues.some((issue) => issue.severity === 'problem' && issue.rule !== 'codec-support' && issue.support?.[target]?.status !== 'supported')
  if (broken) { return 'fails' }
  const tracks = (file.streams || []).map((stream) => ({
    tested: testedTrack(file, stream, target, data),
    caniuse: (file.assessments || []).find((item) => item.stream === stream.index)?.support[target]?.status
  }))
  if (tracks.some((track) => track.tested === 'fails')) { return 'fails' }
  if (file.issues.some((issue) => issue.severity === 'problem' && issue.rule === 'codec-support') && unsupported(file, target)) { return 'fails' }
  // Other concerns (HDR, interlacing, surround…) are not expected to stop playback, so they stay ✔.
  const unknown = tracks.some((track) => !track.tested && (!track.caniuse || track.caniuse === 'unknown')) ||
    (file.issues.some((issue) => issue.rule === 'container-support') && !testedContainer(file.container, target, data))
  return unknown ? 'unknown' : 'plays'
}

// For --verbose: the tested track behind each ✘, e.g. "mp4:ac3 did not play in chrome, firefox (tested with problem-ac3-audio.mp4)".
const testedReasons = (file, browsers, data) => {
  if (file.errors.length) { return [] }
  const groups = {}
  browsers.forEach(({ name, target }) => {
    const evidence = testedPlayback(file, target, data)
    if (evidence?.status === 'fails') { (groups[`${evidence.track}\u0000${evidence.sample}`] ||= []).push(name) }
  })
  return Object.entries(groups).map(([key, names]) => {
    const [track, sample] = key.split('\u0000')
    return `${track} did not play in ${names.join(', ')} (tested with ${sample})`
  })
}

const playback = (file, browsers, data) => Object.fromEntries(browsers.map(({ name, target }) => [name, verdict(file, target, data)]))
const failsSomewhere = (verdicts) => Object.values(verdicts).includes('fails')

export { columns, pickBrowsers, verdict, playback, failsSomewhere, testedReasons, marks }
