// One Strudel REPL per generation. Each file owns its lexical scope, labels,
// solo/mute state and transforms. The last setcpm/setcps sets project tempo.
import * as core from '@strudel/core'
import * as mini from '@strudel/mini'
import * as tonal from '@strudel/tonal'
import { transpiler } from '@strudel/transpiler'
import { patternCode } from './visual/code.js'
import { queryProgram, fileError } from './query-program.js'
export { addWindowEvent } from './query-program.js'

async function installScope(host) {
  await core.evalScope(core, mini, tonal, {
    sliderWithID: (_id, initial) => initial,
    samples: (spec, base) => {
      if (!host) throw Error('Samples need an explicit play or audio export with host permissions.')
      return host.registerSamples(spec, base)
    },
    resetLoadedSounds: () => host?.resetLoadedSounds(),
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

// Raw text and generated visual expressions share one REPL and source order.
// Keep the same per-file coordinate system for spans and diagnostics.
export async function compileSources(patterns, bpm, logTarget, patchSlugs, live, tempoSource, samplers, host) {
  const files = patterns.map(p => ({ id: p.id, name: p.name, code: patternCode(p) }))
  if (!live && !files.some(f => f.code.trim())) return null
  return compilePatterns(files, bpm, logTarget, patchSlugs, tempoSource, samplers, host)
}

export async function compilePatterns(files, bpm, logTarget, patchSlugs = [], tempoSource, samplers, host) {
  const slugs = new Set(patchSlugs)
  if (!files.some((file) => file.code.trim())) {
    throw new Error('Add a Strudel pattern to a playing file first.')
  }
  await installScope(host)
  let cursor = 0
  const repl = core.repl({ getTime: () => cursor / repl.scheduler.cps, transpiler })
  repl.setCps(bpm / 240)
  // Both setcpm and setcps call this scheduler method. Observe actual calls
  // (including expressions that resolve to the current BPM), not source text.
  let tempoFileId
  const setCps = repl.scheduler.setCps.bind(repl.scheduler)
  const layers = new Map()
  for (const file of files) {
    if (!file.code.trim()) continue
    try {
      repl.scheduler.setCps = (cps) => {
        if (tempoSource === 'transport') return
        tempoFileId = file.id
        setCps(cps)
      }
      const pattern = await repl.evaluate(file.code, false)
      if (!pattern) throw repl.state.evalError || new Error('Unable to evaluate pattern.')
      const tempo = Number(repl.scheduler.cps)
      if (!Number.isFinite(tempo) || tempo <= 0) throw new Error('Tempo must be positive.')
      layers.set(file.id, { file, pattern })
    } catch (error) {
      throw fileError(file, error)
    }
  }
  repl.scheduler.setCps = setCps
  const cps = Number(repl.scheduler.cps)
  core.setTime(() => cursor)

  return queryProgram({core,layers,cps,tempoFileId,logTarget,host,samplers,slugs,setCursor:t=>{ cursor=t }})
}
