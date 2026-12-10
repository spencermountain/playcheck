import test from 'tape'
import { trackKeys, testedPlayback } from '../src/compat/tested.js'
import { verdict } from '../cli/grid.js'

const data = { tracks: {
  'mp4:h264:420p8': { chrome: { status: 'plays', sample: 'a.mp4' }, safari: { status: 'plays', sample: 'a.mp4' } },
  'mp4:aac': { chrome: { status: 'plays', sample: 'a.mp4' }, safari: { status: 'plays', sample: 'a.mp4' } },
  'mp4:ac3': { chrome: { status: 'fails', sample: 'b.mp4' }, safari: { status: 'plays', sample: 'b.mp4' } }
} }
const file = (audio) => ({
  container: 'mp4', status: 'concern', errors: [], issues: [], assessments: [],
  streams: [{ index: 0, codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuvj420p', codec_tag_string: 'avc1' }, { index: 1, codec_type: 'audio', codec_name: audio }]
})

test('tracks are keyed by container, codec and, for video, pixel format', (t) => {
  t.deepEqual(trackKeys(file('aac')), ['mp4:h264:420p8', 'mp4:aac'])
  const hevc = { container: 'mp4', streams: [{ codec_type: 'video', codec_name: 'hevc', pix_fmt: 'yuv420p10le', codec_tag_string: 'hev1' }] }
  t.deepEqual(trackKeys(hevc), ['mp4:hevc:420p10:hev1'])
  t.end()
})

test('tested results decide a browser column when every track is known', (t) => {
  t.deepEqual(testedPlayback(file('aac'), 'chrome', data), { status: 'plays' })
  t.deepEqual(testedPlayback(file('ac3'), 'chrome', data), { status: 'fails', track: 'mp4:ac3', sample: 'b.mp4' })
  t.equal(testedPlayback(file('opus'), 'chrome', data), null)
  t.equal(testedPlayback(file('aac'), 'edge', data), null)
  t.end()
})

test('tested results win over caniuse gaps, but not over a broken file', (t) => {
  const unknown = { ...file('ac3'), issues: [{ rule: 'container-support', severity: 'concern', support: { chrome: { status: 'unknown' } } }] }
  t.equal(verdict(unknown, 'chrome', data), 'fails')
  t.equal(verdict(unknown, 'safari', data), 'plays')
  t.equal(verdict(unknown, 'edge', data), 'unknown')
  const broken = { ...file('aac'), issues: [{ rule: 'decode-error', severity: 'problem' }] }
  t.equal(verdict(broken, 'chrome', data), 'fails')
  t.end()
})

test('an unverified container/codec combination is only "no data" where that container was never tested', (t) => {
  const opus = { ...file('aac'), issues: [{ rule: 'container-support', severity: 'concern', support: {} }] }
  opus.streams[1].codec_name = 'opus'
  opus.assessments = [{ stream: 0, support: { chrome: { status: 'supported' }, edge: { status: 'supported' } } }, { stream: 1, support: { chrome: { status: 'supported' }, edge: { status: 'supported' } } }]
  t.equal(verdict(opus, 'chrome', data), 'plays')
  t.equal(verdict(opus, 'edge', data), 'unknown')
  t.end()
})
