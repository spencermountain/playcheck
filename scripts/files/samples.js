// Playback sample definitions, shared by generate.js (files:generate) and test.js (files:test). Not an entry point.
// Each sample is ~3s of moving test pattern + a beeping tone, kept tiny.
// `expect` is our guess at the class, matching playcheck severities:
//   'ok'      - should play everywhere (control)
//   'concern' - should play, but worth a note
//   'problem' - likely won't play (or plays broken) in at least one browser
// The manual answers in tests/playback-results/ are the source of truth, not `expect`.
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

// Prefer Homebrew's keg-only ffmpeg-full (more encoders, e.g. libaom-av1) when installed; env vars win.
const full = ['/opt/homebrew/opt/ffmpeg-full/bin', '/usr/local/opt/ffmpeg-full/bin'].find((dir) => existsSync(join(dir, 'ffmpeg')))
const ffmpeg = process.env.FFMPEG_PATH || (full ? join(full, 'ffmpeg') : 'ffmpeg')
const ffprobe = process.env.FFPROBE_PATH || (full && existsSync(join(full, 'ffprobe')) ? join(full, 'ffprobe') : 'ffprobe')
const seconds = '3'
const picture = (rate = 24, size = '320x180') => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}`]
const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:beep_factor=4:sample_rate=48000']
const av = [...picture(), ...tone]
const h264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p']
const aac = ['-c:a', 'aac', '-b:a', '64k']
const hevc = ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p']
const opus = ['-c:a', 'libopus', '-b:a', '48k']
const faststart = ['-movflags', '+faststart']

const run = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.error) { throw result.error }
  return result
}
const encode = (args, file) => {
  const result = run(ffmpeg, ['-v', 'error', '-y', ...args, '-t', seconds, file])
  if (result.status !== 0) { throw new Error(result.stderr.trim() || `ffmpeg exited ${result.status}`) }
}
// AV1: libaom-av1 if this ffmpeg has it, else libsvtav1.
const av1 = (file) => {
  const encoders = run(ffmpeg, ['-hide_banner', '-encoders']).stdout
  const options = {
    'libaom-av1': ['-c:v', 'libaom-av1', '-cpu-used', '8', '-b:v', '200k'],
    libsvtav1: ['-c:v', 'libsvtav1', '-preset', '12', '-b:v', '200k', '-pix_fmt', 'yuv420p']
  }
  const encoder = Object.keys(options).find((name) => new RegExp(`\\s${name}\\s`).test(encoders))
  if (!encoder) { throw new Error(`No AV1 encoder (libaom-av1 or libsvtav1) in ${ffmpeg}. Install ffmpeg-full (brew install ffmpeg-full) or set FFMPEG_PATH.`) }
  encode([...av, ...options[encoder], ...opus], file)
  return `encoded with ${encoder}`
}
// Errors ffprobe prints while probing headers and the first few frames.
const probeErrors = (file) => run(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', file]).stderr.trim()
// Errors from decoding every frame.
const decodeErrors = (file) => run(ffmpeg, ['-v', 'error', '-i', file, '-f', 'null', '-']).stderr.trim()

// Deterministic PRNG so the same seed corrupts the same bytes.
const random = (seed) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
// Flip bits near the start of H.264 slice NAL units (Annex B), where the slice header
// and reference-marking (mmco) fields live. `pick(index)` chooses which slices to hit.
const corruptSlices = (data, seed, pick) => {
  const next = random(seed)
  const output = Buffer.from(data)
  let slice = 0
  for (let i = 0; i + 3 < output.length; i++) {
    if (output[i] !== 0 || output[i + 1] !== 0 || output[i + 2] !== 1) { continue }
    const start = i + 3
    const type = output[start] & 31
    if (type !== 1 && type !== 5) { continue }
    if (pick(slice++, type)) { output[start + 1 + Math.floor(next() * 4)] ^= 1 << Math.floor(next() * 8) }
  }
  return output
}

// Encode clean H.264, then try seeds until the corrupted file shows the wanted errors.
// Encoders differ between machines, so the seed is searched rather than fixed.
const corruptH264 = ({ pick, accept }) => async (file) => {
  const work = await mkdtemp(join(tmpdir(), 'playcheck-sample-'))
  try {
    const raw = join(work, 'clean.h264')
    encode([...picture(), ...h264, '-profile:v', 'high', '-x264-params', 'keyint=72:ref=4:bframes=3:b-pyramid=normal', '-bsf:v', 'h264_mp4toannexb', '-f', 'h264'], raw)
    const clean = await readFile(raw)
    for (let seed = 1; seed <= 200; seed++) {
      const broken = join(work, 'broken.h264')
      const candidate = join(work, 'candidate.mp4')
      await writeFile(broken, corruptSlices(clean, seed, pick))
      const muxed = run(ffmpeg, ['-v', 'error', '-y', '-r', '24', '-i', broken, ...tone, '-t', seconds, '-c:v', 'copy', ...aac, ...faststart, candidate])
      if (muxed.status !== 0) { continue }
      const found = accept(candidate)
      if (found) {
        await writeFile(file, await readFile(candidate), { flag: 'wx' })
        return `seed ${seed}: ${found}`
      }
    }
    throw new Error('No seed produced the expected decoder errors')
  } finally { await rm(work, { recursive: true, force: true }) }
}

// Encode a full file, then keep only the first `fraction` of its bytes.
const truncated = (args, fraction) => async (file) => {
  const work = await mkdtemp(join(tmpdir(), 'playcheck-sample-'))
  try {
    const full = join(work, 'full.mp4')
    encode(args, full)
    const data = await readFile(full)
    await writeFile(file, data.subarray(0, Math.floor(data.length * fraction)), { flag: 'wx' })
    return `kept ${Math.round(fraction * 100)}% of ${data.length} bytes`
  } finally { await rm(work, { recursive: true, force: true }) }
}

const samples = [
  // Controls
  { name: 'ok-h264-aac.mp4', expect: 'ok', about: 'H.264 + AAC, moov first. Should play everywhere.', args: [...av, ...h264, ...aac, ...faststart] },
  { name: 'ok-vp9-opus.webm', expect: 'ok', about: 'VP9 + Opus WebM.', args: [...av, '-c:v', 'libvpx-vp9', '-b:v', '200k', ...opus] },
  { name: 'ok-aac.m4a', expect: 'ok', about: 'AAC audio only.', args: [...tone, ...aac] },
  { name: 'ok-mp3.mp3', expect: 'ok', about: 'MP3 audio only.', args: [...tone, '-c:a', 'libmp3lame', '-b:a', '64k'] },

  // Concerns: expected to play, worth a note
  { name: 'concern-moov-at-end.mp4', expect: 'concern', about: 'Index (moov) after media data; playback waits for the whole file on slow links.', args: [...av, ...h264, ...aac] },
  { name: 'concern-fragmented.mp4', expect: 'concern', about: 'Fragmented MP4.', args: [...av, ...h264, ...aac, '-movflags', '+frag_keyframe+empty_moov'] },
  { name: 'concern-interlaced.mp4', expect: 'concern', about: 'Interlaced H.264; may show combing.', args: [...picture(48), ...tone, '-vf', 'tinterlace=interleave_top', ...h264, '-flags', '+ilme+ildct', '-x264-params', 'tff=1', ...aac, ...faststart] },
  { name: 'concern-surround.mp4', expect: 'concern', about: '5.1 AAC audio; downmix varies.', args: [...av, ...h264, ...aac, '-ac', '6', ...faststart] },
  { name: 'concern-no-audio.mp4', expect: 'concern', about: 'Video only, no audio track (silence is expected).', args: [...picture(), ...h264, ...faststart] },
  { name: 'concern-60fps.mp4', expect: 'concern', about: 'H.264 at 60 fps.', args: [...picture(60), ...tone, ...h264, ...aac, ...faststart] },
  { name: 'concern-flac.mp4', expect: 'concern', about: 'H.264 + FLAC audio in MP4.', args: [...av, ...h264, '-c:a', 'flac', '-strict', '-2', ...faststart] },
  { name: 'concern-hevc-hvc1.mp4', expect: 'concern', about: 'HEVC tagged hvc1; depends on hardware outside Safari.', args: [...av, ...hevc, '-tag:v', 'hvc1', ...aac, ...faststart] },
  { name: 'concern-hdr-hevc.mp4', expect: 'concern', about: 'HEVC 10-bit with PQ (HDR) colour metadata.', args: [...av, '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:colorprim=9:transfer=16:colormatrix=9', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', '-color_trc', 'smpte2084', '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc', ...aac, ...faststart] },
  { name: 'concern-vp9-profile2.webm', expect: 'concern', about: 'VP9 profile 2 (10-bit).', args: [...av, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p10le', '-profile:v', '2', '-b:v', '200k', ...opus] },
  { name: 'concern-av1-opus.webm', expect: 'concern', about: 'AV1 + Opus; Safari needs AV1 hardware.', build: av1 },

  // Problems: likely fail, or play broken, somewhere
  { name: 'problem-h264-mmco.mp4', expect: 'problem', about: 'Corrupt H.264 reference marking mid-file ("mmco: unref short failure" when decoding).', build: corruptH264({ pick: (slice, type) => type === 1 && slice % 3 === 1, accept: (file) => /mmco/.test(decodeErrors(file)) && 'mmco errors on decode' }) },
  { name: 'problem-h264-corrupt-start.mp4', expect: 'problem', about: 'Corrupt H.264 slices in the first frames; FFprobe itself reports decoder errors.', build: corruptH264({ pick: (slice) => slice < 4, accept: (file) => /h264/.test(probeErrors(file)) && 'decoder errors during ffprobe' }) },
  { name: 'problem-truncated.mp4', expect: 'problem', about: 'Download cut off at 50%: moov present, media data missing.', build: truncated([...av, ...h264, ...aac, ...faststart], 0.5) },
  { name: 'problem-missing-moov.mp4', expect: 'problem', about: 'Moov-at-end file cut off at 90%, so the index is missing.', build: truncated([...av, ...h264, ...aac], 0.9) },
  { name: 'problem-garbage.mp4', expect: 'problem', about: 'Random bytes with an .mp4 name.', build: async (file) => { const next = random(7); await writeFile(file, Buffer.from(Array.from({ length: 16384 }, () => Math.floor(next() * 256))), { flag: 'wx' }); return '16 KiB of noise' } },
  { name: 'problem-empty.mp4', expect: 'problem', about: 'Zero-byte file.', build: async (file) => { await writeFile(file, '', { flag: 'wx' }); return '0 bytes' } },
  { name: 'problem-hevc-hev1.mp4', expect: 'problem', about: 'HEVC tagged hev1 (Safari refuses it).', args: [...av, ...hevc, '-tag:v', 'hev1', ...aac, ...faststart] },
  { name: 'problem-h264-444.mp4', expect: 'problem', about: 'H.264 High 4:4:4 profile.', args: [...av, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv444p', ...aac, ...faststart] },
  { name: 'problem-h264-10bit.mp4', expect: 'problem', about: 'H.264 High 10 profile.', args: [...av, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p10le', ...aac, ...faststart] },
  { name: 'problem-ac3-audio.mp4', expect: 'problem', about: 'H.264 video with AC-3 audio; may play silent.', args: [...av, ...h264, '-c:a', 'ac3', '-b:a', '96k', ...faststart] },
  { name: 'problem-mpeg4-part2.mp4', expect: 'problem', about: 'MPEG-4 Part 2 (Xvid-style) video in MP4.', args: [...av, '-c:v', 'mpeg4', '-q:v', '5', ...aac, ...faststart] },
  { name: 'problem-mkv-h264.mkv', expect: 'problem', about: 'H.264 + AAC in Matroska.', args: [...av, ...h264, ...aac] },
  { name: 'problem-mpeg2.ts', expect: 'problem', about: 'MPEG-2 video + MP2 audio in a transport stream.', args: [...av, '-c:v', 'mpeg2video', '-q:v', '5', '-c:a', 'mp2'] },
  { name: 'problem-prores.mov', expect: 'problem', about: 'ProRes 422 Proxy + PCM in QuickTime.', args: [...av, '-c:v', 'prores_ks', '-profile:v', '0', '-c:a', 'pcm_s16le'] },
  { name: 'problem-avi.avi', expect: 'problem', about: 'MPEG-4 Part 2 + MP3 in AVI.', args: [...av, '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'libmp3lame', '-b:a', '64k'] }
]

export { encode }
export default samples
