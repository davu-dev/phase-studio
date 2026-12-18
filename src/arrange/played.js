import { checkCapturedExtensions } from '../strudel/extensions/metadata.js'
import { checkCsoundNote, checkOrchestra } from './csoundNotes.js'
import { secondsAt, ticksAt } from '../studio/time.js'
import { resolveVoice, soundKey } from '../synthVoices.js'

// Captured clips refer to their original file for inspection. Their only
// playback source is this versioned data, never the shared lexical scope.
export function checkPlayed(record) {
  const fail = () => {
    throw Error('Invalid captured performance.')
  }
  if (record?.version !== 1 || !Number.isFinite(record.seconds) || record.seconds <= 0) fail()
  if ('orchestra' in record) checkOrchestra(record.orchestra)
  for (const key of ['tempoHistory', 'inputs', 'events', 'mix', 'revisions']) {
    const rows = record[key]
    if (!Array.isArray(rows) || rows.length > 65536) fail()
    let last = 0
    for (const row of rows) {
      if (!Number.isFinite(row?.seconds) || row.seconds < last || row.seconds > record.seconds) fail()
      last = row.seconds
      if (['events', 'tempoHistory'].includes(key) && (!Number.isFinite(row.cps) || row.cps <= 0)) fail()
      if (key === 'tempoHistory' && !Number.isFinite(row.cycle)) fail()
      if (key === 'inputs' && (!row.values || !Object.values(row.values).every(Number.isFinite))) fail()
      if (
        key === 'revisions' &&
        (!Number.isSafeInteger(row.revision) || ('source' in row && typeof row.source !== 'string'))
      )
        fail()
      if (key === 'mix' && (!Number.isFinite(row.volume) || row.volume < 0 || row.volume > 1)) fail()
      if (key === 'events') {
        if (
          !Number.isFinite(row.duration) ||
          row.duration < 0 ||
          !row.value ||
          Object.getPrototypeOf(row.value) !== Object.prototype
        )
          fail()
        for (const key of ['elapsed', 'sampleGate']) {
          if (key in row && (!Number.isFinite(row[key]) || row[key] < 0)) fail()
        }
        checkCapturedExtensions(row)
        if ('csound' in row) checkCsoundNote(row, record)
        for (const span of [row.whole, row.part])
          if (!Array.isArray(span) || span.length !== 2 || span.some((v) => typeof v !== 'string')) fail()
      }
    }
  }
  if (record.mix[0]?.seconds !== 0 || record.tempoHistory[0]?.seconds !== 0) fail()
}

export function* playedEvents(clip, start, end, entering, bpm, samplers) {
  const { performance, patternId: fileId, trackId, id: clipId } = clip
  const origin = (clip.clock === 'song' ? 0 : clip.start) - clip.offset
  const from = bpm.duration ? bpm.duration(origin,start) : secondsAt(start - origin, bpm)
  const to = bpm.duration ? bpm.duration(origin,end) : secondsAt(end - origin, bpm)
  const common = { trackId, clipId, fileId, locations: [], captured: true }
  if (entering) {
    const initial = performance.mix.findLast((p) => p.seconds <= from)
    yield { ...common, tick: start, durationTicks: 0, volume: initial.volume, initial: true, value: {} }
  }
  for (const point of performance.mix) {
    if (point.seconds < from || point.seconds >= to || (entering && point.seconds === from)) continue
    yield { ...common, tick: bpm.advance ? bpm.advance(origin,point.seconds) : origin + ticksAt(point.seconds, bpm), durationTicks: 0, volume: point.volume, value: {} }
  }
  for (const row of performance.events) {
    if (row.seconds >= to) break
    const age = Math.max(0, from - row.seconds)
    if (age) {
      if (!entering) continue
      const key = soundKey(row.value.s ?? row.value.sound)
      if (row.csound || row.value._phaseExtension ? age >= row.duration : !row.sampleId && !samplers.has(key) && (age >= row.duration || resolveVoice(row.value, key)?.drum)) continue
    }
    const tick = bpm.advance ? bpm.advance(origin,row.seconds) : origin + ticksAt(row.seconds, bpm)
    const { value, cps, layer, whole, part, elapsed, sampleGate, sampleId } = row
    yield {
      ...common,
      value,
      cps,
      layer,
      whole,
      part,
      elapsed,
      sampleGate,
      sampleId,
      ...(row.csound && { csound: row.csound, gate: row.gate, silent: true }),
      tick: age ? start : tick,
      durationTicks: bpm.advance ? bpm.advance(origin,row.seconds+row.duration)-(age ? start : tick) : ticksAt(Math.max(0, row.duration - age), bpm),
      ...(age && { elapsed: (row.elapsed ?? 0) + age, sampleGate: row.sampleGate ?? row.duration }),
    }
  }
}

// Use saved onset density to partition before a worker query. Never retry
// a procedural source, and keep resume flags only on the first subwindow.
export function capturedWindows(clips, windows, bpm) {
  const result = []
  for (const window of windows) {
    const { start, end } = window.range
    const ticks = []
    const launch = window.range.launch
    for (const source of clips) {
      if (launch && !launch.indices.includes(source.index)) continue
      const clip = launch ? {...source,start:launch.start} : source
      if (clip.start >= end || clip.start + clip.length <= start) continue
      const origin = (clip.clock === 'song' ? 0 : clip.start) - clip.offset
      for (const rows of [clip.performance.events, clip.performance.mix]) {
        for (const row of rows) {
          const tick = bpm.advance ? bpm.advance(origin,row.seconds) : origin + ticksAt(row.seconds, bpm)
          if (tick >= end || tick >= clip.start + clip.length) break
          if (tick >= start && tick >= clip.start) ticks.push(tick)
        }
      }
    }
    if (ticks.length <= 1024) {
      result.push(window)
      continue
    }
    ticks.sort((a, b) => a - b)
    let from = start,
      batchStart = 0
    function emit(to) {
      result.push({
        output: window.output + (from - start),
        range: { ...(from === start && window.range), ...(launch && {launch}), start: from, end: to },
        resume: from === start && window.resume,
      })
      from = to
    }
    for (let i = 0; i < ticks.length; ) {
      let next = i + 1
      while (next < ticks.length && ticks[i] === ticks[next]) next++
      if (i > batchStart && next - batchStart > 1024) {
        emit((ticks[i - 1] + ticks[i]) / 2)
        batchStart = i
      }
      i = next
    }
    emit(end)
  }
  return result
}
