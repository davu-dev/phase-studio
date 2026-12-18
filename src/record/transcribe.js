import { period } from '../sampler/pitch.js'
import { cycleAt, timeAt } from '../strudel/clock.js'
import { secondsAt, ticksAt, ticksPerCycle } from '../studio/time.js'
import { maxPhraseEvents, maxPhraseTicks } from '../visual/code.js'

// One observation per 10 ms. Use a longer window for pitch, but only
// the central hop to decide whether the recording is silent.
const hopSeconds = .01
const minFrames = 6
export const reviewThreshold = .85

export function reviewClock(bpm, tempoMap, offsetSeconds = 0) {
  if (!tempoMap?.length) return tick => secondsAt(tick, bpm)
  const start = cycleAt(offsetSeconds, tempoMap)
  return tick => timeAt(start + tick / ticksPerCycle, tempoMap) - offsetSeconds
}

// Review and snap on the recorded beat grid. The piano roll uses the
// project tempo, so map both ends of each note through the preview clock.
export function arrangeNotes(phrase, clock, tempoMap, offsetSeconds, start = 0) {
  if (!tempoMap?.length) return phrase
  const seconds = reviewClock(clock, tempoMap, offsetSeconds)
  const projectTick = tick => Math.round(clock.advance
    ? clock.advance(start, seconds(tick)) - start : ticksAt(seconds(tick), clock))
  const length = Math.max(1, projectTick(phrase.length))
  if (length > maxPhraseTicks) throw Error('Select up to 64 bars at the project tempo.')
  const events = phrase.events.map(event => {
    const tick = Math.min(length - 1, Math.max(0, projectTick(event.tick)))
    const duration = Math.max(1, projectTick(event.tick + event.duration) - tick)
    return { ...event, tick, duration }
  })
  return { ...phrase, length, events }
}

function takeClock(bpm, { tempoMap, offsetSeconds = 0 }) {
  if (!(Number.isFinite(bpm) && bpm > 0)) throw Error('Check the project tempo.')
  if (!tempoMap?.length) return seconds => Math.round(ticksAt(seconds, bpm))
  for (const [i, { cycle, cps, seconds }] of tempoMap.entries()) {
    const prior = tempoMap[i - 1]
    if (![cycle, cps, seconds].every(Number.isFinite) || cps <= 0 ||
        (prior && (seconds <= prior.seconds || cycle < prior.cycle))) throw Error('Check the take tempo map.')
  }
  const origin = cycleAt(offsetSeconds, tempoMap)
  return seconds => Math.round((cycleAt(offsetSeconds + seconds, tempoMap) - origin) * ticksPerCycle)
}

function downsample(pcm, rate) {
  const stride = Math.max(1, Math.floor(rate / 5200))
  const samples = new Float32Array(Math.floor(pcm.length / stride))
  for (let i = 0, source = 0; i < samples.length; i++) {
    let sum = 0
    for (let j = 0; j < stride; j++) sum += pcm[source++]
    samples[i] = sum / stride
  }
  return { samples, rate: rate / stride }
}

// A chord can correlate strongly at a common subharmonic that nobody
// sang. Require energy in the proposed fundamental, not just periodicity.
function fundamental(frame, rate, hz) {
  const coef = 2 * Math.cos(2 * Math.PI * hz / rate)
  let a = 0, b = 0, energy = 0
  for (const value of frame) {
    const next = value + coef * a - b
    b = a
    a = next
    energy += value * value
  }
  return 2 * (a * a + b * b - coef * a * b) / (energy * frame.length)
}

// Two nearby pitches can look periodic for a single cycle. Compare
// copies roughly 20 ms apart to catch beating within the same window.
function coherence(frame, rate, hz) {
  const lag = Math.max(1, Math.round(.02 * hz)) * rate / hz
  const whole = Math.floor(lag), fraction = lag - whole
  let before = 0, after = 0, dot = 0
  for (let i = whole + 1; i < frame.length; i++) {
    const a = frame[i]
    const b = frame[i - whole] * (1 - fraction) + frame[i - whole - 1] * fraction
    before += a * a
    after += b * b
    dot += a * b
  }
  return before && after ? Math.max(0, dot / Math.sqrt(before * after)) : 0
}

function observations(pcm, sampleRate) {
  const { samples, rate } = downsample(pcm, sampleRate)
  const size = Math.min(samples.length, Math.round(.05 * rate))
  const frames = []
  for (let i = 0; i * hopSeconds * rate < samples.length; i++) {
    const start = Math.round(i * hopSeconds * rate)
    const end = Math.min(samples.length, Math.round((i + 1) * hopSeconds * rate))
    let energy = 0
    for (let j = start; j < end; j++) energy += samples[j] ** 2
    const level = Math.sqrt(energy / Math.max(1, end - start))
    if (level < .0002) {
      frames.push(null)
      continue
    }
    const left = Math.max(0, Math.min(samples.length - size, Math.round((start + end - size) / 2)))
    const frame = samples.subarray(left, left + size)
    const root = period(frame, rate)
    if (!root || fundamental(frame, rate, root.hz) < .075) {
      frames.push({ uncertain: true })
      continue
    }
    frames.push({
      midi: 69 + 12 * Math.log2(root.hz / 440),
      confidence: Math.min(root.confidence, coherence(frame, rate, root.hz), level < .005 ? .65 : 1),
    })
  }
  return frames
}

function groupNotes(frames) {
  const groups = []
  let current
  frames.forEach((frame, i) => {
    if (frame?.midi == null) return
    if (!current || i - current.end > 3 || Math.abs(frame.midi - current.pitch) > .8) {
      current = { start: i, pitch: frame.midi, count: 0, score: 0 }
      groups.push(current)
    }
    current.pitch += (frame.midi - current.pitch) / ++current.count
    current.score += frame.confidence
    current.end = i + 1
  })
  const notes = []
  for (const group of groups) {
    if (group.count < minFrames) continue
    const first = frames[group.start].midi
    const last = frames[group.end - 1].midi
    const midi = Math.round(group.pitch)
    // A continuous slide may have produced several short, apparently
    // periodic segments. Surface their drift to the person reviewing.
    const drifting = Math.abs(last - first) > .75 || Math.abs(group.pitch - midi) > .42
    const confidence = Math.min(group.score / group.count, drifting ? .7 : 1)
    const prev = notes.at(-1)
    if (prev?.midi === midi && group.start - prev.end <= 4) {
      prev.end = group.end
      prev.confidence = Math.min(prev.confidence, confidence)
    } else notes.push({ start: group.start, end: group.end, midi, confidence })
  }
  return notes
}

export function transcribe(pcm, rate, bpm, options = {}) {
  if (!pcm?.length || !Number.isFinite(rate) || rate < 8000 || rate > 192000)
    throw Error('Choose a recording with audio at 8–192 kHz.')
  const tickAt = takeClock(bpm, options)
  const seconds = pcm.length / rate
  const length = Math.max(1, tickAt(seconds))
  if (length > maxPhraseTicks) throw Error('Select up to 64 bars of audio to turn into notes.')
  const frames = observations(pcm, rate)
  const notes = groupNotes(frames)
  if (notes.length > maxPhraseEvents) throw Error('More than 1,024 notes found. Select a shorter region.')
  const at = i => i === frames.length ? seconds : i * hopSeconds
  const events = [], confidence = [], uncertainRanges = []
  for (const note of notes) {
    const tick = Math.min(length - 1, tickAt(at(note.start)))
    const duration = Math.max(1, tickAt(at(note.end)) - tick)
    events.push({ tick, duration, midi: note.midi, sound: 'piano', velocity: .8 })
    confidence.push(note.confidence)
    if (note.confidence >= reviewThreshold) frames.fill(null, note.start, note.end)
  }
  // Any remaining active frames are weak notes or unpitched audio. Keep
  // their source times even if the user later quantizes the proposal.
  for (let i = 0; i < frames.length;) {
    if (!frames[i]) { i++; continue }
    const start = i++
    while (frames[i]) i++
    if (i - start >= minFrames) uncertainRanges.push({ start: at(start), end: at(i) })
  }
  return { phrase: { length, events }, confidence, uncertainRanges }
}
