import { getAnalyser, getInteractive, getVisualTick, paintFrame } from '../engine.js'
import { ticksPerCycle } from '../studio/time.js'
import { pitch } from '../visual/code.js'

const limit = (x, min, max) => Math.max(min, Math.min(max, x))
const palette = ['#ffcb6c', '#92dfbd', '#b69afe', '#8ac4fa', '#ff899f']
function midi(value) {
  if (Number(value.freq) > 0) return 69 + 12 * Math.log2(value.freq / 440)
  try {
    return pitch(value.note ?? value.n)
  } catch {
    return null
  }
}
function note(event, mark) {
  const value = mark.snapshot ?? event.value
  const key = midi(value)
  const label = String(value.label ?? value.note ?? value.s ?? value.sound ?? value.n ?? '·').slice(0, 48)
  return {
    start: event.cycle,
    end: event.cycle + event.gate * event.cps,
    label,
    key,
    lane: key ?? label,
    color: typeof value.color === 'string' ? value.color : null,
  }
}

function drawRoll(ctx, w, h, view, now, rows) {
  const o = view.options
  const vertical = o.vertical ?? view.type === 'wordfall'
  const folded = o.fold ?? (view.type !== 'pianoroll' || view.fileId != null)
  const high = vertical ? w : h
  const wide = vertical ? h : w
  const cycles = limit(+o.cycles || 4, 0.125, 32)
  const playhead = limit(o.playhead ?? 0.5, 0, 1)
  const cursor = wide * playhead
  const rate = wide / cycles
  const min = Number.isFinite(o.minMidi) ? o.minMidi : 10
  const max = Number.isFinite(o.maxMidi) ? o.maxMidi : 90
  const visible = rows.filter(
    (row) => row.end >= now - cycles * playhead && row.start <= now + cycles * (1 - playhead),
  )
  const keys = [...new Set(visible.map((row) => row.lane))].sort((a, b) => Number(a) - Number(b))
  const lanes = new Map(keys.map((k, i) => [k, i]))
  const step = high / Math.max(1, folded || o.autorange ? keys.length : max - min + 1)
  ctx.font = limit(+o.fontSize || 11, 7, 32) + 'px monospace'
  ctx.textBaseline = 'middle'
  for (const row of visible) {
    const active = row.start <= now && now < row.end
    if (!active && o.hideInactive) continue
    const lane = folded || o.autorange || row.key == null ? lanes.get(row.lane) : row.key - min
    const length = Math.max(1, rate * (row.end - row.start) - 1)
    let t = cursor + rate * (row.start - now)
    if (o.flipTime) t = wide - t - length
    const p = o.flipValues ? lane * step : high - (lane + 1) * step
    const [x, y, width, height] = vertical ? [p, t, step - 1, length] : [t, p, length, step - 1]
    ctx.globalAlpha = active ? 1 : 0.48
    ctx.fillStyle = palette[lanes.get(row.lane) % palette.length]
    const color = (active || o.colorizeInactive !== 0) && row.color
    ctx.fillStyle = color || (active ? o.active : o.inactive) || ctx.fillStyle
    ctx.strokeStyle = ctx.fillStyle
    const fill = (active && o.fillActive) || (o.fill ?? view.type !== 'wordfall')
    if (fill) ctx.fillRect(x, y, Math.max(1, width), Math.max(1, height))
    if (o.stroke || (active && o.strokeActive)) ctx.strokeRect(x, y, width, height)
    if ((o.labels ?? view.type === 'wordfall') && height >= 10 && width >= 12) {
      if (fill) ctx.fillStyle = '#111317'
      ctx.fillText(row.label, x + 4, y + height / 2, width - 6)
    }
  }
  ctx.globalAlpha = 0.9
  ctx.fillStyle = o.playheadColor || '#fff'
  const position = o.flipTime ? wide - cursor : cursor
  if (vertical) ctx.fillRect(0, position, w, 1)
  else ctx.fillRect(position, 0, 1, h)
}

function drawWheel(ctx, w, h, view, now, rows) {
  const turn = 2 * Math.PI
  const radius = Math.min(w, h) * 0.43
  const spiral = view.type === 'spiral'
  ctx.translate(w / 2, h / 2)
  ctx.beginPath()
  for (let i = 0; i <= 144; i++) {
    const angle = turn * (i / 12 - 0.25)
    const r = spiral ? (radius * i) / 144 : radius
    ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r)
    if (!spiral && i >= 12) break
  }
  ctx.strokeStyle = '#ffffff36'
  ctx.stroke()
  for (const row of rows) {
    if (row.start > now || row.end < now - 1 || row.key == null) continue
    const angle = turn * (row.key / 12 - 0.25)
    const r = spiral ? (radius * row.key) / 144 : radius
    ctx.beginPath()
    ctx.globalAlpha = limit(1 - (now - row.end), 0, 1)
    ctx.fillStyle = row.color || view.options.active || '#ffc569'
    ctx.arc(r * Math.cos(angle), r * Math.sin(angle), Math.max(2, radius * 0.075), 0, turn)
    ctx.fill()
  }
}

function drawAudio(ctx, w, h, { id, type, options: o }, data, trace) {
  const analyser = getAnalyser(id) ?? getAnalyser()
  if (!analyser) return
  ctx.fillStyle = ctx.strokeStyle = o.color || o.stroke || '#82e0c7'
  ctx.lineWidth = limit(+o.lineWidth || 1.5, 0.5, 12)
  const scale = Number.isFinite(o.scale) ? o.scale : 1
  if (type === 'meter') {
    analyser.getByteTimeDomainData(data)
    let sum = 0,
      peak = 0
    const count = Math.min(analyser.fftSize, data.length)
    for (let i = 0; i < count; i++) {
      const sample = Math.abs(data[i] - 128) / 128
      sum += sample * sample
      peak = Math.max(peak, sample)
    }
    const level = (value) => limit(1 + Math.log10(Math.max(1e-4, value * scale)) / 3, 0, 1) * w
    ctx.fillRect(0, h * 0.25, level(Math.sqrt(sum / count)), h * 0.5)
    if (peak > 0) {
      ctx.fillStyle = peak >= 0.99 ? '#ff758c' : '#ffd079'
      ctx.fillRect(Math.min(w - 2, level(peak)), h * 0.2, 2, h * 0.6)
    }
  } else if (type === 'spectrogram') {
    // Fixed-resolution history bounds GPU memory regardless of panel size.
    if (!trace.history) {
      const canvas = document.createElement('canvas')
      canvas.width = 320
      canvas.height = 96
      trace.history = canvas.getContext('2d')
      if (!trace.history) return
    }
    const history = trace.history
    history.drawImage(history.canvas, -1, 0)
    history.clearRect(319, 0, 1, 96)
    analyser.getByteFrequencyData(data)
    const count = Math.min(analyser.frequencyBinCount, data.length)
    for (let i = 0; i < 96; i++) {
      const bin = Math.floor(count ** (i / 96)) - 1
      const intensity = limit((data[bin] * scale) / 255, 0, 1)
      history.fillStyle = o.color || (intensity > 0.8 ? '#ffc760' : '#82e0c7')
      history.globalAlpha = intensity
      history.fillRect(319, 95 - i, 1, 1)
    }
    history.globalAlpha = 1
    ctx.drawImage(history.canvas, 0, 0, w, h)
  } else if (type === 'scope') {
    analyser.getByteTimeDomainData(data)
    const count = Math.min(analyser.fftSize, data.length)
    ctx.beginPath()
    for (let i = 0; i < count; i++) {
      const y = (o.pos ?? 0.5) + (scale * (data[i] - 128)) / 256
      ctx.lineTo((i * w) / count, y * h)
    }
    ctx.stroke()
  } else {
    analyser.getByteFrequencyData(data)
    const count = Math.min(analyser.frequencyBinCount, data.length)
    for (let i = 0; i < w; i += 4) {
      const bin = Math.floor(Math.pow(count, i / w)) - 1
      ctx.fillRect(i, h, 3, ((-h * data[bin]) / 255) * scale)
    }
  }
}

function drawPrint(ctx, w, h, now, rows) {
  ctx.font = '11px monospace'
  ctx.fillStyle = '#d0d9e4'
  let y = h - 8
  for (let i = rows.length - 1; i >= 0 && y > 0; i--) {
    if (now < rows[i].start) continue
    ctx.fillText(rows[i].start.toFixed(3) + '   ' + rows[i].text, 6, y, w - 12)
    y -= 15
  }
}

// Use the existing event stream, never speculative pattern queries. Bound
// history and pixel cost independently of the audio scheduler.
export function attachVisual(canvas, spec, views) {
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.replaceWith(document.createTextNode('Canvas unavailable. Audio is still running.'))
    return () => {}
  }
  const traces = new Map(views.map((view) => [view.id, { view, rows: [] }]))
  const seen = new WeakSet()
  let width = 0,
    height = 0,
    frame,
    visible = true,
    last = 0,
    previous
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const data = new Uint8Array(4096)
  let painting = false, bitmap, error, closed = false
  async function requestDrawing() {
    if (painting || error) return
    painting = true
    try {
      const next = await paintFrame(spec, canvas.width, canvas.height)
      if (closed || getInteractive()?.spec !== spec) return next?.close()
      bitmap?.close()
      bitmap = next
    } catch (cause) {
      if (closed || getInteractive()?.spec !== spec) return
      error = 'Drawing stopped · ' + String(cause.message ?? cause).slice(0, 180)
      canvas.setAttribute('aria-label', error)
    } finally {
      painting = false
    }
  }
  function draw(now) {
    const current = getInteractive()
    if (current?.spec !== spec) return
    frame = requestAnimationFrame(draw)
    if (now - last < (reduced.matches ? 125 : 33) || !width || !height) return
    last = now
    const cycle = getVisualTick() / ticksPerCycle
    if (current.events !== previous) {
      previous = current.events
      for (const e of current.events) {
        if (!e.visuals || seen.has(e)) continue
        seen.add(e)
        for (const mark of e.visuals) {
          const trace = traces.get(mark.id)
          if (!trace || ['scope', 'spectrum', 'meter', 'spectrogram'].includes(trace.view.type)) continue
          const row = note(e, mark)
          if (trace.view.type === 'print') {
            try {
              row.text = JSON.stringify(e.value).slice(0, 400)
            } catch {
              row.text = row.label
            }
          }
          trace.rows.push(row)
        }
      }
      for (const trace of traces.values())
        trace.rows = trace.rows.slice(-2048).filter((row) => row.end >= cycle - 32)
    }
    ctx.clearRect(0, 0, width, height)
    for (const { view, rows } of traces.values()) {
      ctx.save()
      if (view.options.background) {
        ctx.fillStyle = view.options.background
        ctx.fillRect(0, 0, width, height)
      }
      switch (view.type) {
        case 'draw':
          requestDrawing()
          if (error) {
            ctx.fillStyle = '#ffcb6c'
            ctx.font = '13px monospace'
            ctx.fillText(error, 8, height / 2, Math.max(1, width - 16))
          } else if (bitmap) ctx.drawImage(bitmap, 0, 0, width, height)
          break
        case 'meter':
        case 'spectrogram':
        case 'scope':
        case 'spectrum':
          drawAudio(ctx, width, height, view, data, traces.get(view.id))
          break
        case 'pitchwheel':
        case 'spiral':
          drawWheel(ctx, width, height, view, cycle, rows)
          break
        case 'print':
          drawPrint(ctx, width, height, cycle, rows)
          break
        default:
          drawRoll(ctx, width, height, view, cycle, rows)
      }
      ctx.restore()
    }
  }
  function refresh() {
    cancelAnimationFrame(frame)
    if (visible && !document.hidden) frame = requestAnimationFrame(draw)
  }
  const observer = new ResizeObserver(([entry]) => {
    const box = entry.contentRect
    width = box.width
    height = box.height
    const scale = Math.min(2, devicePixelRatio, 2048 / Math.max(1, width), 1200 / Math.max(1, height))
    canvas.width = Math.ceil(width * scale)
    canvas.height = Math.ceil(height * scale)
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    refresh()
  })
  const inView = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    refresh()
  })
  observer.observe(canvas)
  inView.observe(canvas)
  document.addEventListener('visibilitychange', refresh)
  return () => {
    cancelAnimationFrame(frame)
    closed = true
    bitmap?.close()
    observer.disconnect()
    inView.disconnect()
    document.removeEventListener('visibilitychange', refresh)
  }
}
