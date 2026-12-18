import { installHydra } from './hydra.js'
import { installCsound } from './csound.js'
import { installExtensions } from './extensions/worker.js'
import { libraryCode } from './extensions/libraries.js'
// Runs inside a fresh worker for one candidate. Nothing exported from this
// module is installed in the editor realm.
import * as core from './upstream/core/index.mjs'
import * as edo from './upstream/edo/index.mjs'
import * as tonal from './upstream/tonal/index.mjs'
import * as mini from './upstream/mini/index.mjs'
import * as xen from './upstream/xen/index.mjs'
import * as tidal from './upstream/tidal/tidal.mjs'
import * as mondo from './upstream/mondough/mondough.mjs'
import * as dough from './upstream/dough/lib.mjs'
import * as languageTools from './upstream/transpiler/index.mjs'
import * as pattern from './upstream/pattern/index.mjs'
import { walk } from 'estree-walker'
import { checkCodeLimits, maxCodeBytes } from '../studio/song.js'
import { patternCode } from '../visual/code.js'
import { installConnections } from './transports.js'
import { displays, installControls } from './controls.js'
import { queryProgram } from '../query-program.js'

const { transpiler, evaluate } = languageTools
const libraries = new Map(
  Object.entries({
    core,
    edo,
    tonal,
    mini,
    xen,
    tidal,
    mondo,
    pattern,
    transpiler: languageTools,
  }).map(([name, library]) => ['@strudel/' + name, library]),
)

for (const type of displays) languageTools.registerWidgetType('_' + type)

async function install(host, ui, extensions) {
  await core.evalScope(
    core,
    edo,
    tonal,
    mini,
    xen,
    {
      ...core.registerControl(['labMacro','labValue']),
      ...core.registerControl(['labParam','labAmount']),
      ...core.createParams('labSeed','macro1','macro2','macro3','macro4','labX','labY','labGlide'),
      markcss: core.registerControl('markcss'),
      samples: (spec, base) => host.registerSamples(spec, base),
      resetLoadedSounds: () => host.resetLoadedSounds(),
    },
    tidal,
    mondo,
    dough,
    extensions.bindings,
    ui.bindings,
    installConnections(core),
  )
  core.Pattern.prototype.speak = globalThis.speak = () => {
    throw Error('System speech is unavailable. Use a Shabda speech sample for audio export.')
  }
  // Normal dynamic imports resolve only against the bundled graph. Arbitrary
  // JavaScript still requires trust and can use browser networking.
  globalThis.__phaseImport = async (name) => {
    if (typeof name === 'string' && name.startsWith('local:')) return extensions.load(name.slice(6))
    if (name === 'superdough' || name === '@strudel/webaudio') return extensions.bindings
    if (name === '@strudel/dough') return {...dough,...extensions.bindings}
    if (!libraries.has(name)) throw Error(String(name) + ' is outside the pinned Strudel libraries.')
    return libraries.get(name)
  }
  // Language-side registrations from the pinned website's prelude.
  core.Pattern.prototype.piano = function () {
    return this.fmap((v) => ({ ...v, clip: v.clip ?? 1 }))
      .s('piano')
      .release(0.1)
      .fmap((value) => {
        const pan = 0.25 + 0.5 * Math.min(Math.round(core.valueToMidi(value)) / core.noteToMidi('C8'), 1)
        return { ...value, pan: (value.pan || 1) * pan }
      })
  }
  await evaluate("const ratchet = register('ratchet', (pat) => pat.sometimes(ply(2)))", { addReturn: false })
}

function call(name, ...args) {
  return {
    type: 'CallExpression',
    callee: { type: 'Identifier', name },
    arguments: args.map((value) => (typeof value === 'object' ? value : { type: 'Literal', value })),
  }
}

// Mini locations can come from a helper in another file. Encode the file
// in transpiler-generated offsets, then restore local UTF-16 coordinates.
const stride = maxCodeBytes + 1
function sourceLocations(files, hap) {
  const locations = hap.context.locations
  if (files.length === 1 || !locations) return locations
  return locations.map(({ start, end, ...other }) => {
    const index = Math.floor(start / stride)
    return {
      ...other,
      fileId: files[index]?.id ?? hap.context.fileId,
      start: start - index * stride,
      end: end - index * stride,
    }
  })
}

// Transform each file at its original offsets, then execute the statements
// together in one lexical scope. In multi-file sets an unlabeled final
// expression can supply a channel of its own, including a visual phrase.
function transpileFiles(files, ui, mark, finish) {
  const output = files
    .map(({ code }, index) => {
      mark(index, 1)
      const library = libraryCode(code)
      if (library) return '__phaseSource(' + index + ',1);' + library
      const result = transpiler(code, {
        id: String(index),
        instrument(body) {
          walk(
            { type: 'Program', body },
            {
              enter(node) {
                ui.instrument(node, index, call)
                if (node.type === 'ImportExpression') {
                  this.replace(call('__phaseImport', node.source))
                } else if (
                  files.length > 1 &&
                  node.type === 'CallExpression' &&
                  node.start == null &&
                  ['m', 'tidal', 'mondo', 'mondolang'].includes(node.callee.name) &&
                  node.arguments[1]?.type === 'Literal'
                ) {
                  node.arguments[1].value += index * stride
                }
              },
            },
          )
          const statements = body.splice(0)
          for (const node of statements) {
            const line = node.loc?.start.line ?? node.expression?.loc?.start.line ?? node.argument?.loc?.start.line
            if (line) body.push({ type: 'ExpressionStatement', expression: call('__phaseSource', index, line) })
            if (node.type === 'ReturnStatement' && files.length > 1) {
              body.push({ type: 'ExpressionStatement', expression: call('__phaseFinish', node.argument) })
            } else body.push(node)
          }
        },
      })
      ui.record(index, result.widgets)
      return result.output
    })
    .join('\n')
  globalThis.__phaseSource = mark
  globalThis.__phaseFinish = finish
  mark(0, 1)
  return { output }
}

export async function compileSet(patterns, { mode, bpm, tempoSource }, logTarget, patchSlugs, samplers, host) {
  const sources = patterns.map(p => patternCode(p, samplers))
  const files = patterns.map((p, i) => ({ ...p, code: sources[i] })).filter((f) => f.code.trim())
  if (!files.length) {
    if (mode !== 'live') return null
    throw Error('Add a Strudel pattern to a playing file first.')
  }
  checkCodeLimits(sources)
  const ui = installControls(core, languageTools, files)
  const extensions = installExtensions(core,new Set(patchSlugs))
  await install(host, ui, extensions)
  let cursor = 0,
    tempoFileId,
    file = files[0],
    line,
    labeled = false
  const hydra = installHydra(core)
  const csound = installCsound(core, ()=>file.id, host)
  const owners = new Map()
  function mark(i, n) {
    if (file !== files[i]) labeled = false
    file = files[i]
    line = n
  }
  const repl = core.repl({
    getTime: () => cursor / repl.scheduler.cps,
    transpiler: () =>
      transpileFiles(files, ui, mark, (value) => {
        if (!labeled && core.isPattern(value) && value !== core.silence) value.p('file:' + file.id)
      }),
    beforeEval() {
      const reset = globalThis.hush
      globalThis.hush = () => {
        owners.clear()
        labeled = false
        return reset()
      }
    },
    onLayer(id, pattern) {
      labeled = true
      const fileId = file.id
      owners.set(id, fileId)
      return pattern.withContext((c) => ({ ...c, fileId, layer: id }))
    },
  })
  repl.setCps(bpm / 240)
  const setCps = repl.scheduler.setCps.bind(repl.scheduler)
  repl.scheduler.setCps = (cps) => {
    if (tempoSource === 'transport') return
    tempoFileId = file.id
    setCps(cps)
  }
  const pattern = await repl.evaluate(files[0].code, false)
  const cps = Number(repl.scheduler.cps)
  if (!pattern || !Number.isFinite(cps) || cps <= 0) {
    const cause = repl.state.evalError ?? Error('Tempo must be positive.')
    const error = typeof cause.message === 'string' ? cause : Error(String(cause))
    throw Object.assign(Error(file.name + ': ' + error.message), {
      diagnostic: error.message,
      fileId: file.id,
      line: error.loc?.line ?? (Number(error.message.match(/at line (\d+)/)?.[1]) || line),
    })
  }
  core.setTime(() => cursor)
  const layers = [...owners.keys()]
  const solo = layers.filter((id) => id.length > 1 && id.startsWith('S'))
  // Unlabeled results belong to the last evaluated file, even if the
  // project has empty editor tabs after it.
  const owner = hap => hap.context.fileId ?? files.at(-1).id
  function setClock(cycle, speed, now) {
    cursor = cycle
    repl.scheduler.cps = speed
    core.setClockTime(() => now)
    core.setIsStarted(true)
  }
  function raw(begin, end, speed = cps, controls = {}, seconds = begin/speed, synced = false) {
    setClock(begin, speed, seconds)
    ui.sample(controls)
    const haps = pattern.queryArc(begin, end, { ...controls, _cps: speed, cyclist: synced ? 'neocyclist' : 'cyclist', propagateExceptions: true })
    if (files.length === 1) return haps
    return haps.map((hap) => {
      const locations = sourceLocations(files, hap)
      if (!locations) return hap
      const copy = hap.setContext({ ...hap.context, locations })
      copy.stateful = hap.stateful
      return copy
    })
  }
  const language = {
    raw, setClock, owner,
    extend:extensions.prepare,
    paint(frame) {
      setClock(frame.cycle, frame.cps, frame.seconds)
      ui.sample(frame.inputs)
      return ui.paint(frame, pattern)
    },
    hydraFrame(frame) {
      setClock(frame.cycle, frame.bpm / 240, frame.time)
      return hydra.frame(frame)
    },
    interactive: ui.describe(),
    ...(hydra.scene && {hydra:hydra.scene,hydraValues:hydra.values}),
    ...(csound() && {csound:csound()}),
    repl,
    layers: solo.length ? solo : layers,
    query({ start, end }) {
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > 8)
        throw Error('Invalid query window.')
      const haps = raw(start, end)
      if (haps.length > 2048) throw Error('Too many simultaneous events. Reduce pattern density.')
      return {
        cps,
        events: haps.map((h) => [Number(h.whole?.begin), Number(h.whole?.end),
          h.whole && h.value && typeof h.value === 'object' ?
            extensions.prepare(h,h.value,+h.duration/cps,cps,+h.whole.begin/cps) : h.value, h.context.locations]),
        owners: haps.map((h) => ({ fileId: owner(h), layer: h.context.layer })),
        parts: haps.map((h) => [h.part.begin.toFraction(), h.part.end.toFraction()]),
      }
    },
  }
  // One query per arc even when the stack feeds multiple placements. Never
  // replay stale signal or random values across successive transport windows.
  const cache = new Map()
  const program = queryProgram({
    core,
    logTarget,
    host,
    extend:extensions.prepare,
    cps,
    tempoFileId,
    samplers,
    slugs: new Set(patchSlugs),
    files: new Map(files.map((file) => [file.id, file])),
    read(begin, end, id) {
      const key = begin + ':' + end
      if (!cache.has(key)) {
        const byFile = new Map()
        for (const hap of raw(begin, end)) {
          const key = owner(hap)
          if (!byFile.has(key)) byFile.set(key, [])
          byFile.get(key).push(hap)
        }
        if (cache.size >= 32) cache.delete(cache.keys().next().value)
        cache.set(key, byFile)
      }
      return cache.get(key).get(id) ?? []
    },
  })
  return { ...program, language, beginWindow: () => cache.clear() }
}
