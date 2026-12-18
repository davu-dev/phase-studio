import { planSample } from './strudel/samplePlayback.js'
import { sampleKey } from './strudel/sampleRegistry.js'
import { resolveVoice, soundKey } from './synthVoices.js'

export function addWindowEvent(events, event) {
  if (events.length >= 2048) {
    throw Object.assign(new Error('Too many simultaneous events. Reduce pattern density.'), { fileId: event.fileId })
  }
  events.push(event)
}

function canResume(value, slugs) {
  const key = soundKey(value.s ?? value.sound)
  const voice = resolveVoice(value, key, slugs.has(key))
  return voice && !voice.drum
}

export function fileError(file, cause) {
  const message = cause?.message ?? String(cause)
  const line = cause?.loc?.line ?? Number(message.match(/at line (\d+)/)?.[1])
  return Object.assign(new Error(`${file.name}: ${message}`), { fileId: file.id, line: line || undefined })
}


export function queryProgram({ core,layers,cps,tempoFileId,logTarget,host,samplers,slugs,setCursor,read }) {
  // Some Strudel modules report errors through the REPL log and drop the
  // affected notes. Surface those failures in the correct source file.
  let queryError
  logTarget?.addEventListener(core.logKey, ({ detail }) => {
    if (detail.type === 'error' || /^\[[^\]]+\] error:/.test(detail.message)) {
      queryError = new Error(detail.message)
    }
  })

  // Keep one entry point per placement for this compiled generation. Only
  // prior held gates are reusable. Query new onsets afresh on every wrap.
  const histories = new WeakMap()
  function queryPattern(fileId, from, to, resume = false, placement) {
    const layer = layers.get(fileId)
    if (!layer || from >= to) return []
    const { file, pattern } = layer
    setCursor(from)
    const events = []
    function collect(begin, end) {
      queryError = null
      const haps = read ? read(begin,end,fileId) :
        pattern.queryArc(begin, end, { _cps: cps, cyclist: 'phase', propagateExceptions: true })
      if (queryError) throw queryError
      for (const hap of haps) {
        if (!hap.hasOnset() && !(resume && hap.whole && Number(hap.part.begin) === 0)) continue
        const held = hap.whole.begin < from
        if (hap.context.external)
          throw Error('Device outputs require Strudel Live. Import a recording into Arrange.')
        if (hap.context.onSchedule)
          throw Error('External scheduling and system speech cannot be captured here. Use a Shabda speech sample for audio export.')
        hap.ensureObjectValue()
        const e = hap.value
        const { csound } = hap.context
        const key = soundKey(e.s ?? e.sound)
        const remote = held && !csound && host?.registry?.has(sampleKey(key, e.bank))
        if (held && (!resume || (!csound && !remote && !canResume(e, slugs)))) continue
        if (hap.value.cps != null && Number(hap.value.cps) !== cps) {
          throw new Error('Use setcpm or setcps for a single project tempo.')
        }
        const start = held ? core.Fraction(from) : hap.whole.begin
        // An ungated one-shot can outlast its Strudel step or end before
        // it. Placement and range ends still limit the resulting voice.
        const elapsed = held ? Number(start.sub(hap.whole.begin)) / cps : 0
        let duration = held ? hap.endClipped.sub(start) : hap.duration
        let sampleGate
        if (held && !csound && (remote || samplers?.has(key))) {
          sampleGate = Number(hap.duration) / cps
          if (remote) {
            // Only the host knows decoded duration and the root chosen for
            // this hit. Defer its EOF and release check until preload.
            const gated = e.clip != null || e.loop != null || e.release != null
            if (gated && e.cut == null && e.scut == null && elapsed >= sampleGate + Math.max(.01, e.release ?? 0)) continue
            if (duration < 0) duration = core.Fraction(0)
          } else {
            const plan = planSample({ value:e, elapsed, sampleGate }, samplers)
            if (!plan && e.cut == null && e.scut == null) continue
            duration = core.Fraction(plan ? (plan.length || plan.remaining) * cps : 0)
          }
        }
        if ((sampleGate == null && !(duration > 0)) || !Number.isFinite(Number(duration))) continue
        addWindowEvent(events, { fileId, value: e, start, duration,
          ...(csound && { csound, silent:true, cps, gate:Number(hap.duration) / cps }),
          ...(held && { elapsed }), ...(sampleGate != null && { sampleGate }), locations: hap.context.locations ?? [],
          ...(hap.context.layer && {layer:hap.context.layer}) })
      }
    }
    try {
      // A .clip or .duration can extend beyond the nominal Strudel span.
      // Only at a discontinuity, recover still-held onsets in bounded chunks.
      if (resume && from > 0) {
        const prior = histories.get(placement)
        if (prior?.from === from) events.push(...prior.held)
        else {
          for (let cycle = 0; cycle < from; cycle += 8) collect(cycle, Math.min(from, cycle + 8))
          if (placement) histories.set(placement, { from, held: events.slice() })
        }
      }
      collect(from, to)
      return events.sort((a, b) => a.start - b.start)
    } catch (error) {
      throw fileError(file, error)
    }
  }

  // The original engine consumes seconds. Keep the worker score in cycles
  // until its final conversion to absolute song ticks.
  function query(from, to, resume = false) {
    const events = []
    for (const id of layers.keys()) {
      for (const event of queryPattern(id, from, to, resume)) {
        addWindowEvent(events, { ...event, start: event.start / cps, duration: event.duration / cps })
      }
    }
    return events.sort((a, b) => a.start - b.start)
  }

  return { bpm: cps * 240, tempoFileId, queryPattern, query }
}
