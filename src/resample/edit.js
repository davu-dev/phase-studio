import { waveHeader } from '../platform/waveHeader.js'
import { checkWavSize } from '../platform/media.js'

export const frames = audio => audio.channels[0].length
export const whole = audio => ({ start:0, end:frames(audio) })

export function checkLength(audio, length) {
  if (!Number.isSafeInteger(length) || length <= 0) throw Error('Keep at least one frame of audio.')
  const bytes = length * audio.channels.length * ((audio.bits ?? 16) / 8)
  checkWavSize(44 + bytes + bytes % 2)
}

export function copyRegion({ audio, range }) {
  return { ...audio, channels:audio.channels.map(c => c.slice(range.start, range.end)) }
}

function concat(pieces) {
  const length = pieces.reduce((size, c) => size + c.length, 0)
  const result = new Float32Array(length)
  let at = 0
  for (const c of pieces) {
    result.set(c, at)
    at += c.length
  }
  return result
}

// All ranges are half-open in original sample frames, independent of hardware rate.
export function changeRegion({ audio, splits, range }, replacement, insert = false) {
  const start = insert && range.atEnd ? frames(audio) : range.start
  const end = insert ? start : range.end
  const added = replacement ? frames(replacement) : 0
  const delta = added - (end - start)
  const length = frames(audio) + delta
  checkLength(audio, length)
  if (replacement && (audio.rate !== replacement.rate || replacement.channels.length !== audio.channels.length ||
    replacement.channels.some(c => c.length !== added))) throw Error('The sample rate and channels must match.')
  const channels = audio.channels.map((c, i) => concat([
    c.subarray(0, start), ...(replacement ? [replacement.channels[i]] : []), c.subarray(end),
  ]))
  const marks = delta ? splits.flatMap(n => n <= start ? [n] : n >= end ? [n + delta] : []) : splits
  const at = Math.min(start, length - 1)
  return {
    audio:{ ...audio, channels },
    splits:[...new Set(marks.filter(n => n > 0 && n < length))],
    range:{ start:at, end:at + (added || 1), ...(!added && start === length && { atEnd:true }) },
  }
}

export function parts({ splits, audio }) {
  return [...splits, frames(audio)].map((end, i) => ({ start:splits[i-1] ?? 0, end }))
}

export function splitRegion(doc) {
  const { start, end } = doc.range
  const edges = [start, end].filter(n => n && n < frames(doc.audio) && !doc.splits.includes(n))
  if (!edges.length && end - start > 1) edges.push(Math.floor((start + end) / 2))
  const splits = [...new Set([...doc.splits, ...edges])].sort((a,b) => a-b)
  if (splits.length === doc.splits.length) throw Error('Select a new split position inside a section.')
  if (splits.length > 127) throw Error('Use up to 128 sections in a recording.')
  const result = { ...doc, splits }
  return { ...result, range:parts(result).find(p => p.start <= start && p.end > start) }
}

export function movePart(doc, direction) {
  const regions = parts(doc)
  const i = regions.findIndex(p => p.start === doc.range.start && p.end === doc.range.end)
  const to = i + direction
  if (i < 0 || !regions[to]) throw Error('Select a section with a neighbor on that side.')
  const [moving] = regions.splice(i, 1)
  regions.splice(to, 0, moving)
  const channels = doc.audio.channels.map(c => concat(regions.map(p => c.subarray(p.start, p.end))))
  let offset = 0
  const splits = regions.slice(0, -1).map(p => offset += p.end - p.start)
  const result = { audio:{ ...doc.audio, channels }, splits }
  return { ...result, range:parts(result)[to] }
}

// Overlap the previous section with the start of the selected one. Linear
// weights also keep correlated copies at their original level.
export function joinParts(doc, length) {
  const sections = parts(doc)
  const i = sections.findIndex(p => p.start === doc.range.start)
  if (i < 1) throw Error('Select the section after the join.')
  const left = sections[i-1], right = sections[i]
  if (!Number.isInteger(length) || length <= 0 || length > Math.min(left.end-left.start, right.end-right.start))
    throw Error('Choose a shorter crossfade that fits both sections.')
  const start = right.start - length
  const channels = doc.audio.channels.map(c => {
    const out = concat([c.subarray(0, right.start), c.subarray(right.start + length)])
    for (let j = 0; j < length; j++) {
      const t = (j + 1) / (length + 1)
      out[start + j] = c[start + j] * (1-t) + c[right.start + j] * t
    }
    return out
  })
  return {
    audio:{ ...doc.audio, channels },
    splits:doc.splits.filter(f => f !== right.start).map(f => f > right.start ? f - length : f),
    range:{ start:left.start, end:right.end - length },
  }
}

export function stripSilence(audio, db, minimum) {
  const limit = 10 ** (db / 20)
  const [left, right] = audio.channels
  let run = 0, write = 0
  const channels = audio.channels.map(c => new Float32Array(c.length))
  for (let i = 0; i <= left.length; i++) {
    if (i < left.length && Math.abs(left[i]) < limit && (!right || Math.abs(right[i]) < limit)) {
      run++
      continue
    }
    if (run && run < minimum) {
      for (let ch = 0; ch < channels.length; ch++)
        channels[ch].set(audio.channels[ch].subarray(i-run, i), write)
      write += run
    }
    run = 0
    if (i < left.length) {
      channels[0][write] = left[i]
      if (right) channels[1][write] = right[i]
      write++
    }
  }
  if (!write) throw Error('Entire selection is silence at this threshold.')
  if (write === left.length) throw Error('No silence found at these settings.')
  return { rate:audio.rate, channels:channels.map(c => c.slice(0, write)) }
}

// Editor undo is private until a new WAV is saved. Limit both snapshots
// and retained PCM, without charging multiple marker edits for the same buffer.
export function steps(state, action) {
  const { current, past, future } = state
  if (action === 'undo') return past.length
    ? { current:past.at(-1), past:past.slice(0,-1), future:[...future,current] } : state
  if (action === 'redo') return future.length
    ? { current:future.at(-1), past:[...past,current], future:future.slice(0,-1) } : state
  const history = [...past, current].slice(-32)
  let bytes = 0
  const seen = new Set([action.audio])
  for (let i = history.length-1; i >= 0; i--) {
    const { audio } = history[i]
    if (seen.has(audio)) continue
    seen.add(audio)
    bytes += frames(audio) * audio.channels.length * 4
    if (bytes > 128 * 1024 * 1024) {
      history.splice(0,i+1)
      break
    }
  }
  return { current:action, past:history, future:[] }
}

// Never peak-normalize the untouched part of a recording. Write PCM using
// the same scaling as decodeWav, including -32768 and silent passages.
export function asWave(audio) {
  const n = frames(audio), count = audio.channels.length
  const bits = audio.bits ?? 16, width = bits / 8
  checkLength(audio, n)
  const size = n * count * width
  const bytes = new Uint8Array(44 + size + size % 2)
  bytes.set(new Uint8Array(waveHeader(n, audio.rate, count, bits).buffer))
  const view = new DataView(bytes.buffer)
  for (let ch = 0; ch < count; ch++) {
    const c = audio.channels[ch]
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(c[i])) throw Error('Invalid samples in edit.')
      const pos = 44 + (i * count + ch) * width
      if (bits === 32) view.setFloat32(pos, c[i], true)
      else if (bits === 24) {
        const sample = Math.max(-8388608, Math.min(8388607, Math.round(c[i] * 8388608)))
        view.setUint16(pos, sample, true)
        view.setInt8(pos+2, sample >> 16)
      } else view.setInt16(pos, Math.max(-32768, Math.min(32767, Math.round(c[i] * 32768))), true)
    }
  }
  return bytes
}
