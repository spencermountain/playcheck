// Playback sample definitions, shared by generate.js (files:generate) and test.js (files:test). Not an entry point.
// Every video sample is ~3s of moving test pattern with a beeping tone, so each one should show
// a picture AND make sound. If either is missing, it didn't play. Samples marked `audio: true`
// are audio files (no picture by design): they only need to make the tone.
// `expect` is playcheck's guess at the class:
//   'ok'      - should play everywhere (control)
//   'concern' - should still play; playcheck notes it, but it is not a playback failure
//   'problem' - likely won't play (or plays without picture or sound) in at least one browser
// The manual answers in results/ are the source of truth, not `expect`.
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

// Machine-specific settings (e.g. FFMPEG_PATH) from the git-ignored .env, if present. Shell variables win.
const localEnv = new URL('../../.env', import.meta.url)
if (existsSync(localEnv)) { process.loadEnvFile(localEnv) }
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

// Async (not spawnSync) so generate.js can animate its spinner while FFmpeg runs.
const run = (command, args) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
  child.on('error', reject)
  child.on('close', (status) => resolve({ status, stdout, stderr }))
})
const encode = async (args, file) => {
  const result = await run(ffmpeg, ['-v', 'error', '-y', ...args, '-t', seconds, file])
  if (result.status !== 0) { throw new Error(result.stderr.trim() || `ffmpeg exited ${result.status}`) }
}
// AV1: libaom-av1 if this ffmpeg has it, else libsvtav1.
const av1 = (audio, extra = []) => async (file) => {
  const encoders = (await run(ffmpeg, ['-hide_banner', '-encoders'])).stdout
  const options = {
    'libaom-av1': ['-c:v', 'libaom-av1', '-cpu-used', '8', '-b:v', '200k'],
    libsvtav1: ['-c:v', 'libsvtav1', '-preset', '12', '-b:v', '200k', '-pix_fmt', 'yuv420p']
  }
  const encoder = Object.keys(options).find((name) => new RegExp(`\\s${name}\\s`).test(encoders))
  if (!encoder) { throw new Error(`No AV1 encoder (libaom-av1 or libsvtav1) in ${ffmpeg}. Install ffmpeg-full (brew install ffmpeg-full) or set FFMPEG_PATH.`) }
  await encode([...av, ...options[encoder], ...audio, ...extra], file)
  return `encoded with ${encoder}`
}
// Errors ffprobe prints while probing headers and the first few frames.
const probeErrors = async (file) => (await run(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', file])).stderr.trim()
// Errors from decoding every frame.
const decodeErrors = async (file) => (await run(ffmpeg, ['-v', 'error', '-i', file, '-f', 'null', '-'])).stderr.trim()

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
    await encode([...picture(), ...h264, '-profile:v', 'high', '-x264-params', 'keyint=72:ref=4:bframes=3:b-pyramid=normal', '-bsf:v', 'h264_mp4toannexb', '-f', 'h264'], raw)
    const clean = await readFile(raw)
    for (let seed = 1; seed <= 200; seed++) {
      const broken = join(work, 'broken.h264')
      const candidate = join(work, 'candidate.mp4')
      await writeFile(broken, corruptSlices(clean, seed, pick))
      const muxed = await run(ffmpeg, ['-v', 'error', '-y', '-r', '24', '-i', broken, ...tone, '-t', seconds, '-c:v', 'copy', ...aac, ...faststart, candidate])
      if (muxed.status !== 0) { continue }
      const found = await accept(candidate)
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
    await encode(args, full)
    const data = await readFile(full)
    await writeFile(file, data.subarray(0, Math.floor(data.length * fraction)), { flag: 'wx' })
    return `kept ${Math.round(fraction * 100)}% of ${data.length} bytes`
  } finally { await rm(work, { recursive: true, force: true }) }
}

const vorbis = ['-c:a', 'libvorbis', '-q:a', '2']
// HE-AAC needs an encoder FFmpeg's own AAC lacks: AudioToolbox (macOS) or libfdk_aac.
const heAac = async (file) => {
  const encoders = (await run(ffmpeg, ['-hide_banner', '-encoders'])).stdout
  const options = { aac_at: ['-c:a', 'aac_at', '-profile:a', '4', '-b:a', '48k'], libfdk_aac: ['-c:a', 'libfdk_aac', '-profile:a', 'aac_he', '-b:a', '48k'] }
  const encoder = Object.keys(options).find((name) => new RegExp(`\\s${name}\\s`).test(encoders))
  if (!encoder) { throw new Error(`No HE-AAC encoder (aac_at or libfdk_aac) in ${ffmpeg}.`) }
  await encode([...av, ...h264, ...options[encoder], ...faststart], file)
  return `encoded with ${encoder}`
}
// A file with only a subtitle track: nothing to see or hear.
const subtitlesOnly = async (file) => {
  const work = await mkdtemp(join(tmpdir(), 'playcheck-sample-'))
  try {
    const srt = join(work, 'captions.srt')
    await writeFile(srt, '1\n00:00:00,000 --> 00:00:03,000\nThere is no picture or sound in this file.\n')
    const result = await run(ffmpeg, ['-v', 'error', '-y', '-i', srt, '-c:s', 'mov_text', file])
    if (result.status !== 0) { throw new Error(result.stderr.trim() || `ffmpeg exited ${result.status}`) }
    return 'subtitle track only'
  } finally { await rm(work, { recursive: true, force: true }) }
}
const note = {
  colour: 'Colours may look washed out, dark or extra bright; that is expected. Answer only whether it played.',
  combing: 'You may see thin horizontal comb lines on moving edges; that is expected. Answer only whether it played.'
}

const samples = [
  // Controls
  { name: 'ok-h264-aac.mp4', expect: 'ok', about: 'H.264 + AAC in MP4, index first. Should play everywhere.', args: [...av, ...h264, ...aac, ...faststart] },
  { name: 'ok-vp9-opus.webm', expect: 'ok', about: 'VP9 + Opus in WebM.', args: [...av, '-c:v', 'libvpx-vp9', '-b:v', '200k', ...opus] },
  { name: 'ok-vp8-vorbis.webm', expect: 'ok', about: 'VP8 + Vorbis in WebM (the original WebM pairing).', args: [...av, '-c:v', 'libvpx', '-b:v', '300k', ...vorbis] },
  { name: 'ok-h264-baseline.mp4', expect: 'ok', about: 'H.264 Baseline profile + AAC (the most compatible H.264).', args: [...av, ...h264, '-profile:v', 'baseline', ...aac, ...faststart] },
  { name: 'ok-h264-mp3.mp4', expect: 'ok', about: 'H.264 + MP3 audio in MP4.', args: [...av, ...h264, '-c:a', 'libmp3lame', '-b:a', '64k', ...faststart] },

  // Concerns: expected to play, worth a note
  { name: 'concern-moov-at-end.mp4', expect: 'concern', about: 'Index (moov) after the media data; on slow links playback waits for the whole file.', args: [...av, ...h264, ...aac] },
  { name: 'concern-fragmented.mp4', expect: 'concern', about: 'Fragmented MP4 (as used for streaming).', args: [...av, ...h264, ...aac, '-movflags', '+frag_keyframe+empty_moov'] },
  { name: 'concern-interlaced.mp4', expect: 'concern', about: `Interlaced H.264. ${note.combing}`, args: [...picture(48), ...tone, '-vf', 'tinterlace=interleave_top', ...h264, '-flags', '+ilme+ildct', '-x264-params', 'tff=1', ...aac, ...faststart] },
  { name: 'concern-surround.mp4', expect: 'concern', about: '5.1 surround AAC audio; your speakers get a stereo mix.', args: [...av, ...h264, ...aac, '-ac', '6', ...faststart] },
  { name: 'concern-60fps.mp4', expect: 'concern', about: 'H.264 at 60 frames per second.', args: [...picture(60), ...tone, ...h264, ...aac, ...faststart] },
  { name: 'concern-flac.mp4', expect: 'concern', about: 'H.264 + FLAC audio in MP4.', args: [...av, ...h264, '-c:a', 'flac', '-strict', '-2', ...faststart] },
  { name: 'concern-h264-opus.mp4', expect: 'concern', about: 'H.264 + Opus audio in MP4.', args: [...av, ...h264, ...opus, '-strict', '-2', ...faststart] },
  { name: 'concern-vp9-opus.mp4', expect: 'concern', about: 'VP9 + Opus in MP4 (instead of WebM).', args: [...av, '-c:v', 'libvpx-vp9', '-b:v', '200k', ...opus, ...faststart] },
  { name: 'concern-h264-fullrange.mp4', expect: 'concern', about: `H.264 with full-range (JPEG) colour levels. ${note.colour}`, args: [...av, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuvj420p', ...aac, ...faststart] },
  { name: 'concern-he-aac.mp4', expect: 'concern', about: 'H.264 + HE-AAC (AAC with spectral band replication, used by radio and low-bitrate streams).', build: heAac },
  { name: 'concern-h264-aac.mov', expect: 'concern', about: 'H.264 + AAC in a QuickTime .mov (as phones and Macs record).', args: [...av, ...h264, ...aac, ...faststart] },
  { name: 'concern-hevc-hvc1.mp4', expect: 'concern', about: 'HEVC (H.265) tagged hvc1; outside Safari it depends on hardware support.', args: [...av, ...hevc, '-tag:v', 'hvc1', ...aac, ...faststart] },
  { name: 'concern-hdr-hevc.mp4', expect: 'concern', about: `HEVC 10-bit HDR. ${note.colour}`, args: [...av, '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:colorprim=9:transfer=16:colormatrix=9', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', '-color_trc', 'smpte2084', '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc', ...aac, ...faststart] },
  { name: 'concern-vp9-profile2.webm', expect: 'concern', about: `VP9 10-bit (profile 2). ${note.colour}`, args: [...av, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p10le', '-profile:v', '2', '-b:v', '200k', ...opus] },
  { name: 'concern-av1-opus.webm', expect: 'concern', about: 'AV1 + Opus in WebM; Safari needs AV1 hardware.', build: av1(opus) },
  { name: 'concern-av1-aac.mp4', expect: 'concern', about: 'AV1 + AAC in MP4; Safari needs AV1 hardware.', build: av1(aac, faststart) },

  // Less common video codecs (all with a tone)
  { name: 'concern-hevc-iphone.mov', expect: 'concern', about: 'HEVC (hvc1) + AAC in .mov, as iPhones record by default.', args: [...av, ...hevc, '-tag:v', 'hvc1', ...aac, ...faststart] },
  { name: 'concern-vp9-444.webm', expect: 'concern', about: 'VP9 profile 1 (4:4:4 colour).', args: [...av, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv444p', '-profile:v', '1', '-b:v', '200k', ...opus] },
  { name: 'problem-vvc.mp4', expect: 'problem', about: 'H.266 / VVC (successor to HEVC) + AAC. Needs an FFmpeg built with libvvenc.', args: [...av, '-c:v', 'libvvenc', '-preset', 'faster', ...aac, ...faststart] },
  { name: 'problem-dnxhr.mov', expect: 'problem', about: 'Avid DNxHR (editing format) + PCM in QuickTime.', args: [...av, '-c:v', 'dnxhd', '-profile:v', 'dnxhr_lb', '-pix_fmt', 'yuv422p', '-c:a', 'pcm_s16le'] },
  { name: 'problem-jpeg2000.mov', expect: 'problem', about: 'JPEG 2000 video + PCM in QuickTime (digital cinema/archive).', args: [...av, '-c:v', 'jpeg2000', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le'] },
  { name: 'problem-ffv1.mkv', expect: 'problem', about: 'FFV1 lossless video + FLAC in Matroska (archival).', args: [...av, '-c:v', 'ffv1', '-c:a', 'flac'] },
  { name: 'problem-cineform.mov', expect: 'problem', about: 'GoPro CineForm + PCM in QuickTime.', args: [...av, '-c:v', 'cfhd', '-pix_fmt', 'yuv422p10le', '-c:a', 'pcm_s16le'] },
  { name: 'problem-qtrle.mov', expect: 'problem', about: 'QuickTime Animation (RLE) + PCM (screen recordings, motion graphics).', args: [...av, '-c:v', 'qtrle', '-c:a', 'pcm_s16le'] },
  { name: 'problem-svq1.mov', expect: 'problem', about: 'Sorenson Video 1 + PCM in QuickTime (1990s QuickTime).', args: [...av, '-c:v', 'svq1', '-c:a', 'pcm_s16le'] },
  { name: 'problem-cinepak.avi', expect: 'problem', about: 'Cinepak + PCM in AVI (1990s CD-ROM video).', args: [...av, '-c:v', 'cinepak', '-c:a', 'pcm_s16le'] },
  { name: 'problem-huffyuv.avi', expect: 'problem', about: 'HuffYUV lossless + PCM in AVI.', args: [...av, '-c:v', 'huffyuv', '-c:a', 'pcm_s16le'] },
  { name: 'problem-divx3.avi', expect: 'problem', about: 'MS-MPEG-4 v3 (DivX 3) + MP3 in AVI.', args: [...av, '-c:v', 'msmpeg4', '-q:v', '5', '-c:a', 'libmp3lame', '-b:a', '64k'] },
  { name: 'problem-realvideo.rm', expect: 'problem', about: 'RealVideo 2 + RealAudio 1 (.rm).', args: [...av, '-c:v', 'rv20', '-q:v', '5', '-c:a', 'real_144', '-ar', '8000', '-ac', '1'] },
  { name: 'problem-vc2.mkv', expect: 'problem', about: 'SMPTE VC-2 (Dirac) + FLAC in Matroska (broadcast).', args: [...av, '-c:v', 'vc2', '-b:v', '2M', '-c:a', 'flac'] },
  { name: 'problem-amr-3gp.3gp', expect: 'problem', about: 'H.263 + AMR-NB speech audio in 3GP (old phone recordings). Needs FFmpeg with libopencore_amrnb.', args: [...picture(24, '352x288'), ...tone, '-c:v', 'h263', '-q:v', '5', '-c:a', 'libopencore_amrnb', '-ar', '8000', '-ac', '1', '-b:a', '12.2k'] },
  { name: 'problem-truehd.mkv', expect: 'problem', about: 'H.264 + Dolby TrueHD audio in Matroska (Blu-ray rips).', args: [...av, ...h264, '-c:a', 'truehd', '-strict', '-2'] },

  // Audio files: no picture by design, answer yes if you hear the tone
  { name: 'ok-aac.m4a', expect: 'ok', audio: true, about: 'AAC in .m4a.', args: [...tone, ...aac] },
  { name: 'ok-mp3.mp3', expect: 'ok', audio: true, about: 'MP3.', args: [...tone, '-c:a', 'libmp3lame', '-b:a', '64k'] },
  { name: 'ok-wav.wav', expect: 'ok', audio: true, about: '16-bit PCM WAV.', args: [...tone, '-c:a', 'pcm_s16le'] },
  { name: 'concern-flac.flac', expect: 'concern', audio: true, about: 'FLAC in a .flac file.', args: [...tone, '-c:a', 'flac'] },
  { name: 'concern-vorbis.ogg', expect: 'concern', audio: true, about: 'Vorbis in Ogg.', args: [...tone, ...vorbis] },
  { name: 'concern-opus.opus', expect: 'concern', audio: true, about: 'Opus in Ogg (.opus).', args: [...tone, ...opus] },
  { name: 'concern-aac-adts.aac', expect: 'concern', audio: true, about: 'Raw AAC stream (.aac, ADTS), as some radio streams use.', args: [...tone, ...aac] },
  { name: 'concern-wav-float.wav', expect: 'concern', audio: true, about: '32-bit float PCM WAV.', args: [...tone, '-c:a', 'pcm_f32le'] },
  { name: 'concern-webm-opus.webm', expect: 'concern', audio: true, about: 'Opus in an audio-only WebM.', args: [...tone, ...opus] },
  { name: 'problem-aiff.aiff', expect: 'problem', audio: true, about: 'AIFF (Apple PCM).', args: [...tone, '-c:a', 'pcm_s16be'] },
  { name: 'problem-alac.m4a', expect: 'problem', audio: true, about: 'Apple Lossless (ALAC) in .m4a.', args: [...tone, '-c:a', 'alac'] },
  { name: 'problem-caf.caf', expect: 'problem', audio: true, about: 'Core Audio Format (.caf) with Apple Lossless.', args: [...tone, '-c:a', 'alac'] },
  { name: 'problem-mulaw.wav', expect: 'problem', audio: true, about: 'G.711 mu-law WAV (telephone audio).', args: [...tone, '-c:a', 'pcm_mulaw', '-ar', '8000', '-ac', '1'] },
  { name: 'problem-adpcm.wav', expect: 'problem', audio: true, about: 'IMA ADPCM WAV (voice recorders, old games).', args: [...tone, '-c:a', 'adpcm_ima_wav'] },
  { name: 'problem-wma.wma', expect: 'problem', audio: true, about: 'Windows Media Audio 2 (.wma).', args: [...tone, '-c:a', 'wmav2', '-b:a', '64k'] },
  { name: 'problem-ac3.ac3', expect: 'problem', audio: true, about: 'Raw Dolby Digital (.ac3).', args: [...tone, '-c:a', 'ac3', '-b:a', '96k'] },
  { name: 'problem-mp2.mp2', expect: 'problem', audio: true, about: 'MPEG Layer II (.mp2, broadcast audio).', args: [...tone, '-c:a', 'mp2', '-b:a', '128k'] },
  { name: 'problem-amr.amr', expect: 'problem', audio: true, about: 'AMR-NB speech (.amr, phone voice memos). Needs FFmpeg with libopencore_amrnb.', args: [...tone, '-c:a', 'libopencore_amrnb', '-ar', '8000', '-ac', '1', '-b:a', '12.2k'] },
  { name: 'problem-speex.spx', expect: 'problem', audio: true, about: 'Speex in Ogg (.spx). Needs FFmpeg with libspeex.', args: [...tone, '-c:a', 'libspeex', '-ar', '16000', '-ac', '1'] },
  { name: 'problem-wavpack.wv', expect: 'problem', audio: true, about: 'WavPack (.wv).', args: [...tone, '-c:a', 'wavpack'] },
  { name: 'problem-tta.tta', expect: 'problem', audio: true, about: 'True Audio (.tta).', args: [...tone, '-c:a', 'tta'] },
  { name: 'problem-realaudio.ra', expect: 'problem', audio: true, about: 'RealAudio 1 (.ra).', args: [...tone, '-c:a', 'real_144', '-ar', '8000', '-ac', '1', '-f', 'rm'] },

  // Problems: likely fail, or play without picture or sound, somewhere
  { name: 'problem-h264-mmco.mp4', expect: 'problem', about: 'Damaged H.264 mid-file ("mmco: unref short failure" when decoding).', build: corruptH264({ pick: (slice, type) => type === 1 && slice % 3 === 1, accept: async (file) => /mmco/.test(await decodeErrors(file)) && 'mmco errors on decode' }) },
  { name: 'problem-h264-corrupt-start.mp4', expect: 'problem', about: 'Damaged H.264 in the first frames.', build: corruptH264({ pick: (slice) => slice < 4, accept: async (file) => /h264/.test(await probeErrors(file)) && 'decoder errors during ffprobe' }) },
  { name: 'problem-truncated.mp4', expect: 'problem', about: 'Download cut off halfway: the index is there, half the media is missing.', build: truncated([...av, ...h264, ...aac, ...faststart], 0.5) },
  { name: 'problem-missing-moov.mp4', expect: 'problem', about: 'Index-at-end file cut off at 90%, so the index is missing.', build: truncated([...av, ...h264, ...aac], 0.9) },
  { name: 'problem-garbage.mp4', expect: 'problem', about: 'Random bytes with an .mp4 name.', build: async (file) => { const next = random(7); await writeFile(file, Buffer.from(Array.from({ length: 16384 }, () => Math.floor(next() * 256))), { flag: 'wx' }); return '16 KiB of noise' } },
  { name: 'problem-empty.mp4', expect: 'problem', about: 'Zero-byte file.', build: async (file) => { await writeFile(file, '', { flag: 'wx' }); return '0 bytes' } },
  { name: 'problem-hevc-hev1.mp4', expect: 'problem', about: 'HEVC tagged hev1 (Safari refuses this tag).', args: [...av, ...hevc, '-tag:v', 'hev1', ...aac, ...faststart] },
  { name: 'problem-h264-444.mp4', expect: 'problem', about: 'H.264 High 4:4:4 profile.', args: [...av, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv444p', ...aac, ...faststart] },
  { name: 'problem-h264-10bit.mp4', expect: 'problem', about: 'H.264 High 10 profile.', args: [...av, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p10le', ...aac, ...faststart] },
  { name: 'problem-ac3-audio.mp4', expect: 'problem', about: 'H.264 video with AC-3 (Dolby Digital) audio; often plays silent.', args: [...av, ...h264, '-c:a', 'ac3', '-b:a', '96k', ...faststart] },
  { name: 'problem-eac3-audio.mp4', expect: 'problem', about: 'H.264 video with E-AC-3 (Dolby Digital Plus) audio; often plays silent.', args: [...av, ...h264, '-c:a', 'eac3', '-b:a', '96k', ...faststart] },
  { name: 'problem-dts-audio.mp4', expect: 'problem', about: 'H.264 video with DTS audio; often plays silent.', args: [...av, ...h264, '-c:a', 'dca', '-strict', '-2', ...faststart] },
  { name: 'problem-alac-audio.mp4', expect: 'problem', about: 'H.264 video with Apple Lossless (ALAC) audio.', args: [...av, ...h264, '-c:a', 'alac', ...faststart] },
  { name: 'problem-h264-pcm.mov', expect: 'problem', about: 'H.264 + uncompressed PCM audio in QuickTime (as some cameras record).', args: [...av, ...h264, '-c:a', 'pcm_s16le', ...faststart] },
  { name: 'problem-subtitles-only.mp4', expect: 'problem', about: 'Only a subtitle track: no picture and no sound at all.', build: subtitlesOnly },
  { name: 'problem-mpeg4-part2.mp4', expect: 'problem', about: 'MPEG-4 Part 2 (Xvid/DivX-style) video in MP4.', args: [...av, '-c:v', 'mpeg4', '-q:v', '5', ...aac, ...faststart] },
  { name: 'problem-mkv-h264.mkv', expect: 'problem', about: 'H.264 + AAC in Matroska (.mkv).', args: [...av, ...h264, ...aac] },
  { name: 'problem-hevc.mkv', expect: 'problem', about: 'HEVC + AAC in Matroska (.mkv).', args: [...av, ...hevc, ...aac] },
  { name: 'problem-h264-aac.ts', expect: 'problem', about: 'H.264 + AAC in a transport stream (.ts), like a single HLS segment.', args: [...av, ...h264, ...aac] },
  { name: 'problem-mpeg2.ts', expect: 'problem', about: 'MPEG-2 video + MP2 audio in a transport stream (.ts).', args: [...av, '-c:v', 'mpeg2video', '-q:v', '5', '-c:a', 'mp2'] },
  { name: 'problem-mpeg1.mpg', expect: 'problem', about: 'MPEG-1 video + MP2 audio (.mpg).', args: [...av, '-c:v', 'mpeg1video', '-q:v', '5', '-c:a', 'mp2', '-b:a', '128k'] },
  { name: 'problem-mjpeg.mov', expect: 'problem', about: 'Motion JPEG + PCM in QuickTime (older cameras).', args: [...av, '-c:v', 'mjpeg', '-q:v', '5', '-pix_fmt', 'yuvj420p', '-c:a', 'pcm_s16le'] },
  { name: 'problem-prores.mov', expect: 'problem', about: 'ProRes 422 Proxy + PCM in QuickTime (editing format).', args: [...av, '-c:v', 'prores_ks', '-profile:v', '0', '-c:a', 'pcm_s16le'] },
  { name: 'problem-avi.avi', expect: 'problem', about: 'MPEG-4 Part 2 + MP3 in AVI.', args: [...av, '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'libmp3lame', '-b:a', '64k'] },
  { name: 'problem-theora-vorbis.ogv', expect: 'problem', about: 'Theora + Vorbis in Ogg (.ogv); dropped by most browsers.', args: [...av, '-c:v', 'libtheora', '-q:v', '5', ...vorbis] },
  { name: 'problem-flv.flv', expect: 'problem', about: 'Flash Video (Sorenson H.263 + MP3).', args: [...av, '-c:v', 'flv', '-q:v', '5', '-c:a', 'libmp3lame', '-ar', '44100', '-b:a', '64k'] },
  { name: 'problem-wmv.wmv', expect: 'problem', about: 'Windows Media Video 8 + WMA in ASF (.wmv).', args: [...av, '-c:v', 'wmv2', '-q:v', '5', '-c:a', 'wmav2', '-b:a', '64k'] },
  { name: 'problem-h263.3gp', expect: 'problem', about: 'H.263 + AAC in 3GP (old feature-phone format).', args: [...picture(24, '352x288'), ...tone, '-c:v', 'h263', '-q:v', '5', ...aac, '-ar', '44100'] }
]

export { encode, ffmpeg, ffprobe }
export default samples
