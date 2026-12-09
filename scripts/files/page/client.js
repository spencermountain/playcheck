const answers = { y: 'ok', n: 'problem' }
const $ = (id) => document.getElementById(id)
const { browser, samples } = await (await fetch('/samples')).json()
let index = -1
let media
let auto
// Every answer is also kept here, so the final page can offer them for copying if saving failed.
const report = { browser, userAgent: navigator.userAgent, recordedAt: new Date().toISOString(), results: [] }
let unsaved = 0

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
  $('about').textContent = sample.audio ? `Audio file, no picture: answer yes if you hear the tone. ${sample.about}` : sample.about
  // Audio files use <audio> too, so a browser that only supports them as audio still gets a fair test.
  media = document.createElement(sample.audio ? 'audio' : 'video')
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
  report.results = report.results.filter((item) => item.file !== sample.name)
  report.results.push({ file: sample.name, expect: sample.expect, answer, sha256: sample.sha256, auto: observed })
  try {
    const response = await fetch('/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: sample.name, answer, auto: observed, userAgent: navigator.userAgent }) })
    if (!response.ok) { throw new Error(`status ${response.status}`) }
    $('status').textContent = `Saved: ${sample.name} = ${answer}`
  } catch (error) {
    unsaved += 1
    $('status').textContent = `Not saved on the computer (${error.message}); it will be in the results box at the end.`
  }
}

const finish = () => {
  media?.pause()
  $('player').replaceChildren()
  $('name').textContent = ''
  $('about').textContent = ''
  $('answer-buttons').hidden = true
  $('progress').textContent = `Done: ${samples.length} samples.${unsaved ? ` ${unsaved} answer(s) could not be saved, so copy the results below.` : ' You can close this tab and stop the script.'}`
  const order = samples.map((sample) => sample.name)
  report.results.sort((a, b) => order.indexOf(a.file) - order.indexOf(b.file))
  $('report').value = JSON.stringify(report, null, 2)
  // The server already saved every answer; the copy box is only a fallback when saving failed.
  $('done').hidden = !unsaved
}

const start = () => {
  index = 0
  $('start-buttons').hidden = true
  $('answer-buttons').hidden = false
  show()
}

const act = async (key) => {
  if (index < 0) {
    if (key === ' ') { start() }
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
}

document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) { return }
  if (event.key === ' ' && index < 0) { event.preventDefault() }
  act(event.key.toLowerCase()).catch((error) => { $('status').textContent = error.message })
})
$('start').addEventListener('click', start)
;[['yes', 'y'], ['no', 'n'], ['replay', 'r'], ['back', 'arrowleft']].forEach(([id, key]) => {
  $(id).addEventListener('click', () => act(key).catch((error) => { $('status').textContent = error.message }))
})
$('copy').addEventListener('click', async () => {
  $('report').select()
  try {
    await navigator.clipboard.writeText($('report').value)
    $('copy').textContent = 'Copied'
  } catch {
    // Clipboard API needs https or localhost; on a phone over plain http, fall back to the selection.
    $('copy').textContent = document.execCommand('copy') ? 'Copied' : 'Select all and copy'
  }
})
