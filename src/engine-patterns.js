// One Strudel REPL per generation. Each file owns its lexical scope, labels,
// solo/mute state and transforms. The last setcpm/setcps sets project tempo.
import * as core from '@strudel/core'
import * as mini from '@strudel/mini'
import * as tonal from '@strudel/tonal'
import { transpiler } from '@strudel/transpiler'

function fileError(file, cause) {
  const message = cause?.message ?? String(cause)
  const line = cause?.loc?.line ?? Number(message.match(/at line (\d+)/)?.[1])
  return Object.assign(new Error(`${file.name}: ${message}`), { fileId: file.id, line: line || undefined })
}

async function installScope() {
  await core.evalScope(core, mini, tonal, {
    sliderWithID: (_id, initial) => initial,
    samples() {
      throw new Error('Remote samples are unavailable. Use a built-in sound or a Sound Lab patch.')
    },
  })
  // A single-quoted JS string has no absolute source location. Reserve
  // highlights for transpiled mini notation (double quotes and backticks).
  core.setStringParser((text) => mini.m(text, -1))
  // REPL visualizers have no DOM in a worker. Preserve their audio chains.
  for (const name of ['scope', 'spectrum', 'pianoroll', 'punchcard', 'pitchwheel', 'spiral', 'wordfall']) {
    for (const prefix of ['', '_']) {
      core.Pattern.prototype[prefix + name] ??= function () {
        return this
      }
    }
  }
}

export async function compilePatterns(files, bpm, logTarget) {
  if (!files.some((file) => file.code.trim())) {
    throw new Error('Add a Strudel pattern to a playing file first.')
  }
  await installScope()
  let cursor = 0
  const repl = core.repl({ getTime: () => cursor / repl.scheduler.cps, transpiler })
  repl.setCps(bpm / 240)
  const layers = []
  for (const file of files) {
    if (!file.code.trim()) continue
    try {
      const pattern = await repl.evaluate(file.code, false)
      if (!pattern) throw repl.state.evalError || new Error('Unable to evaluate pattern.')
      const tempo = Number(repl.scheduler.cps)
      if (!Number.isFinite(tempo) || tempo <= 0) throw new Error('Tempo must be positive.')
      layers.push({ file, pattern })
    } catch (error) {
      throw fileError(file, error)
    }
  }
  const cps = Number(repl.scheduler.cps)
  core.setTime(() => cursor)

  // Some Strudel modules report errors through the REPL log and drop the
  // affected notes. Surface those failures in the correct source file.
  let queryError
  logTarget?.addEventListener(core.logKey, ({ detail }) => {
    if (detail.type === 'error' || /^\[[^\]]+\] error:/.test(detail.message)) {
      queryError = new Error(detail.message)
    }
  })

  function query(from, to, resume = false) {
    cursor = from
    const events = []
    for (const { file, pattern } of layers) {
      try {
        queryError = null
        const haps = pattern.queryArc(from, to, { _cps: cps, cyclist: 'phase', propagateExceptions: true })
        if (queryError) throw queryError
        for (const hap of haps) {
          // A live update may land halfway through a long chord. Restart its
          // remaining gate once at the handoff, without re-hitting old drums.
          const continuing =
            resume &&
            hap.whole &&
            Number(hap.part.begin) === from &&
            (hap.value?.note != null || hap.value?.freq != null)
          if (!hap.hasOnset() && !continuing) continue
          hap.ensureObjectValue()
          if (hap.value.cps != null && Number(hap.value.cps) !== cps) {
            throw new Error('Use setcpm or setcps for a single project tempo.')
          }
          const onset = Number(hap.whole.begin)
          const start = Math.max(from, onset)
          const duration = (Number(hap.duration) - (start - onset)) / cps
          if (!(duration > 0 && Number.isFinite(duration))) continue
          if (events.length >= 2048) throw new Error('Too many simultaneous events. Reduce pattern density.')
          events.push({
            fileId: file.id,
            value: hap.value,
            start: start / cps,
            duration,
            locations: hap.context.locations ?? [],
          })
        }
      } catch (error) {
        throw fileError(file, error)
      }
    }
    return events.sort((a, b) => a.start - b.start)
  }

  return { bpm: cps * 240, query }
}
