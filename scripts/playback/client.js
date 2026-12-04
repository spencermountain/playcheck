const answers = { y: 'played', p: 'partial', n: 'failed' }
const $ = (id) => document.getElementById(id)
const samples = await (await fetch('/samples')).json()
let index = -1
let media
let auto

// Observations recorded next to your answer; useful when the browser and your eyes disagree.
const watch = (element) => {
  const seen = { events: [], maxTime: 0, error: null }
  ;['loadedmetadata', 'loadeddata', 'canplay', 'playing', 'stalled', 'waiting', 'ended', 'error'].forEach((name) => {
    element.addEventListener(name, () => {
      if (!seen.events.includes(name)) { seen.events.push(name) }
      if (name === 'error') { seen.error = `${element.error?.code}: ${element.error?.message || ''}` }
    })
  })
  element.addEventListener('timeupdate', () => { seen.maxTime = Math.max(seen.maxTime, element.currentTime) })
  return () => {
    const quality = element.getVideoPlaybackQuality?.()
    return {
      ...seen,
      duration: Number.isFinite(element.duration) ? element.duration : null,
      width: element.videoWidth || null,
      height: element.videoHeight || null,
      frames: quality ? { total: quality.totalVideoFrames, dropped: quality.droppedVideoFrames } : null
    }
  }
}

const show = () => {
  media?.pause()
  const sample = samples[index]
  $('progress').textContent = `${index + 1} of ${samples.length}`
  $('name').textContent = sample.name
  $('about').textContent = sample.about
  media = document.createElement(/\.(m4a|mp3)$/.test(sample.name) ? 'audio' : 'video')
  media.controls = true
  media.playsInline = true
  const observe = watch(media)
  auto = observe
  media.src = `/media/${sample.name}`
  $('player').replaceChildren(media)
  media.play().catch((error) => { observe.rejected = `${error.name}: ${error.message}` })
}

const record = async (answer) => {
  const sample = samples[index]
  const observed = { ...auto(), playRejected: auto.rejected || null }
  const response = await fetch('/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: sample.name, answer, auto: observed, userAgent: navigator.userAgent }) })
  if (!response.ok) { throw new Error(`Could not save answer (${response.status})`) }
  $('status').textContent = `Saved: ${sample.name} = ${answer}`
}

const finish = () => {
  media?.pause()
  $('player').replaceChildren()
  $('name').textContent = ''
  $('about').textContent = ''
  $('progress').textContent = `Done: ${samples.length} samples. You can close this tab and stop the script.`
}

document.addEventListener('keydown', async (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) { return }
  const key = event.key.toLowerCase()
  try {
    if (index < 0) {
      if (key === ' ') { event.preventDefault(); index = 0; show() }
      return
    }
    if (index >= samples.length) { return }
    if (answers[key]) {
      await record(answers[key])
      index += 1
      if (index < samples.length) { show() } else { finish() }
    } else if (key === 'r') {
      media.currentTime = 0
      media.play().catch(() => {})
    } else if (key === 'arrowleft' && index > 0) {
      index -= 1
      show()
    }
  } catch (error) { $('status').textContent = error.message }
})
