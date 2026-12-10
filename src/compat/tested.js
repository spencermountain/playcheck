import tested from './tested.json' with { type: 'json' }

// What real browsers did with playcheck's own test samples (built by scripts/files/tested.js from
// results/*-latest.json). Each audio or video track is reduced to a key such as "mp4:h264:420p8",
// "mp4:hevc:420p8:hev1" or "mov:pcm_s16le", and each key records whether it played in each tested browser.

// "yuv420p10le" -> "420p10", "yuvj420p" -> "420p8". Other pixel formats (rgb24…) are kept as they are.
const pixels = (format = '') => {
  const match = format.match(/^yuvj?(4\d\d)p(\d+)?/)
  return match ? `${match[1]}p${match[2] || 8}` : format || 'unknown'
}

const trackKey = (container, stream) => {
  const key = [container, stream.codec_name]
  if (stream.codec_type === 'video') {
    key.push(pixels(stream.pix_fmt))
    // hev1 and hvc1 differ for Apple devices.
    if (stream.codec_name === 'hevc' && /^\w{4}$/.test(stream.codec_tag_string || '')) { key.push(stream.codec_tag_string) }
  }
  return key.join(':')
}
const trackKeys = (file) => (file.streams || []).map((stream) => trackKey(file.container, stream))

// 'plays' or 'fails' for one track in one browser, or undefined when it wasn't tested.
const testedTrack = (file, stream, target, data = tested) => data.tracks[trackKey(file.container, stream)]?.[target]?.status
// Whether any sample in this container was tested in this browser.
const testedContainer = (container, target, data = tested) => Object.entries(data.tracks).some(([key, entry]) => key.startsWith(`${container}:`) && entry[target])

// 'plays' when every track is known to play in this browser, 'fails' when any track is known not to
// (with the track and the sample that showed it), otherwise null: no tested evidence either way.
const testedPlayback = (file, target, data = tested) => {
  const keys = trackKeys(file)
  if (!keys.length) { return null }
  const found = keys.map((key) => ({ key, ...data.tracks[key]?.[target] }))
  const failed = found.find((item) => item.status === 'fails')
  if (failed) { return { status: 'fails', track: failed.key, sample: failed.sample } }
  return found.every((item) => item.status === 'plays') ? { status: 'plays' } : null
}

export { trackKey, trackKeys, testedTrack, testedContainer, testedPlayback, tested }
