import { installDrawing } from './drawing.js'
import { liveSequence, sequenceWidget } from './sequenceControls.js'

// Worker-side bindings. Only serializable descriptors cross the port. Dynamic
// input is sampled by the same query that creates the audible event.
export const displays = [
  'punchcard',
  'pianoroll',
  'wordfall',
  'pitchwheel',
  'spiral',
  'scope',
  'spectrum',
  'meter',
  'spectrogram',
  'print',
]

function presentation(options = {}) {
  const result = {}
  for (const [key, value] of Object.entries(options ?? {})) {
    if (
      typeof value === 'boolean' ||
      Number.isFinite(value) ||
      (typeof value === 'string' && value.length <= 120)
    )
      result[key] = value
  }
  return result
}

function capture(value) {
  if (!value || typeof value !== 'object') return { s: value }
  const { note, n, freq, sound, s, color, label } = value
  return { note, n, freq, sound, s, color, label }
}

function literal(node) {
  if (node?.type === 'Literal') return node.value
  if (node?.callee?.name === 'm') return node.arguments[0]?.value
}

function deviceFamily(name) {
  if (/^midi(?:n|keys)$/.test(name)) return 'midi'
  if (/^mic(?:Level|Peak|Band)$/.test(name)) return 'mic'
  if (name === 'gamepad') return 'pads'
  if (name === 'websocket') return 'socket'
  if (/^(?:(?:acceleration|acc|gravity|grav)[XYZ]|(?:rotation|rot|orientation|ori|absoluteOrientation|absOri)(?:[XYZABG]|Alpha|Beta|Gamma))$/.test(name))
    return 'motion'
}

export function installControls(core, tools, files) {
  let inputs = {}
  const spec = { pointer: false, keys: [], widgets: [], global: [], sources: [] }
  const inline = new Map()
  const keyIds = new Map()
  const constants = new Map()
  const sequences = new Map()
  const aliases = (key) => core.keyAlias.get(key) ?? key
  const sliderId = (index, from) => 'uiSlider_' + index + '_' + from

  function add(list, item) {
    if (list.length >= 64) throw Error('Use at most 64 live controls or visualizations per project.')
    list.push(item)
    return item
  }
  function instrument(node, index, call) {
    if (node.type === 'VariableDeclaration' && node.kind === 'const')
      for (const { id, init } of node.declarations)
        if (id.type === 'Identifier') constants.set(id.name, init)
    if (node.type === 'Identifier' && /^mouse[xXyY]$/.test(node.name)) spec.pointer = true
    if (node.type === 'Identifier') {
      const family = deviceFamily(node.name)
      if (family && !spec.devices?.includes(family)) (spec.devices ??= []).push(family)
    }
    if (node.type !== 'CallExpression') return
    const name = node.callee.name ?? node.callee.property?.name
    const [first, second] = node.arguments
    if (name === 'sliderWithID' && String(first?.value).startsWith('slider_')) {
      first.value = sliderId(index, first.value.slice(7))
    }
    if (name === 'keyDown' || name === 'whenKey' || name === '_keyDown') {
      const refs = first?.type === 'ArrayExpression' ? first.elements : [first]
      for (const ref of refs) {
        const raw = literal(ref)
        if (typeof raw !== 'string') continue
        for (const key of raw.split(':').map(aliases)) {
          if (keyIds.has(key) || key.length > 32) continue
          const id = 'uiKey_' + spec.keys.length
          add(spec.keys, { key, id })
          keyIds.set(key, id)
        }
      }
    }
    if (!['beat', 'struct'].includes(name) || !node.callee.property || !first) return
    // Flat lists have a compact literal edit. More complex expressions keep
    // their original source and all timing outside the selected cells.
    if (flat(node, index, call, name, first, second)) return
    const file = files[index]
    const sequence = sequenceWidget(core, constants, file, name, first, second)
    if (!sequence) return
    const { widget, original } = sequence
    const id = 'uiBeat_' + index + '_' + widget.from
    sequences.set(id, add(spec.widgets, { ...widget, id, fileId: file.id }))
    node.arguments[0] = call('__phaseSequence', id, original)
  }
  function flat(node, index, call, name, first, second) {
    if (first.callee?.name !== 'm') return
    const raw = literal(first)
    if (typeof raw !== 'string' || !Number.isInteger(first.arguments[1]?.value)) return
    const file = files[index]
    const from = first.arguments[1].value + 1
    if (file.code.slice(from, from + raw.length) !== raw) return
    const structure = name === 'struct'
    const cells = raw.split(/ +/)
    const steps = structure ? cells.length : literal(second)
    if (!Number.isInteger(steps) || steps < 1 || steps > 64) return
    let chosen, binary
    if (structure) {
      binary = cells.every((c) => c === '0' || c === '1')
      if (!binary && !cells.every((c) => c === 'x' || c === '~')) return
      chosen = cells.flatMap((c, i) => (c === '1' || c === 'x' ? [i] : []))
    } else {
      if (!/^(?:~|\d+(?:,\d+)*)$/.test(raw)) return
      chosen = raw === '~' ? [] : raw.split(',').map(Number)
      if (chosen.some((i) => i >= steps) || new Set(chosen).size !== chosen.length) return
    }
    const id = 'uiBeat_' + index + '_' + from
    // Two 32-bit banks keep each control exactly representable as a number.
    const masks = [0, 0]
    for (const i of chosen) masks[i >> 5] += 2 ** (i % 32)
    add(spec.widgets, {
      id,
      fileId: file.id,
      type: name,
      from,
      to: from + raw.length,
      steps,
      binary,
      value: masks[0],
      ...(steps > 32 && { high: masks[1] }),
    })
    node.arguments[0] = call('__phaseBeat', id, first, steps, structure, ...masks)
    return true
  }
  function record(index, widgets = []) {
    for (const widget of widgets) {
      const id = widget.type === 'slider' ? sliderId(index, widget.from) : tools.getWidgetID(widget)
      inline.set(id, { id, fileId: files[index].id, from: widget.from, to: widget.to })
    }
  }

  function sliderWithID(id, value, min = 0, max = 1, step = (max - min) / 1000) {
    const range = inline.get(id)
    if (![value, min, max, step].every(Number.isFinite) || min >= max || step <= 0)
      throw Error('slider expects a numeric value, increasing range and positive step.')
    if (range && !spec.widgets.some((w) => w.id === id)) {
      const code = files.find((file) => file.id === range.fileId).code
      // Computed expressions can play but must never be overwritten by a drag.
      const runtimeOnly = !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(code.slice(range.from, range.to))
      add(spec.widgets, { ...range, type: 'slider', min, max, step, value, runtimeOnly })
    }
    return core.ref(() => inputs[id] ?? value)
  }

  function __phaseBeat(id, original, count, structure, lowDefault, highDefault) {
    let previous, previousHigh, pattern
    return new core.Pattern((state) => {
      const low = inputs[id] ?? lowDefault
      const high = inputs[id + '_hi'] ?? highDefault
      if (low === lowDefault && high === highDefault) return original.query(state)
      if (low !== previous || high !== previousHigh) {
        previous = low
        previousHigh = high
        const cells = Array.from({ length: count }, (_, i) => Number(!!((i < 32 ? low : high) & (1 << i))))
        const steps = cells.flatMap((active, i) => (active ? [core.pure(i)] : []))
        pattern = structure ? core.sequence(...cells) : steps.length ? core.stack(...steps) : core.silence
      }
      return pattern.query(state)
    })
  }

  const keyHeld = (key) =>
    (Array.isArray(key) ? key : String(key).split(':')).every((k) => inputs[keyIds.get(aliases(k))] === 1)
  const mousex = core.signal((t, controls) => controls?.mousex ?? 0)
  const mousey = core.signal((t, controls) => controls?.mousey ?? 0)
  const drawing = installDrawing(core, () =>
    add(spec.global, { type: 'draw', id: 'drawing', options: {} }),
  )
  const bindings = {
    ...drawing.bindings,
    sliderWithID,
    slider: (value) => core.pure(value),
    __phaseBeat,
    __phaseSequence: (id, original) => liveSequence(core, original, sequences.get(id), () => inputs),
    mousex,
    mousey,
    mouseX: mousex,
    mouseY: mousey,
    _keyDown: keyHeld,
    keyDown: core.register('keyDown', (pat) => pat.fmap(keyHeld)),
    whenKey: core.register(
      'whenKey',
      (input, transform, pat) => pat.when(input.fmap(keyHeld), transform),
      false,
    ),
  }
  function attach(pat, type, opts, id) {
    const anchor = inline.get(id)
    const options = presentation(opts)
    if (anchor) {
      if (!spec.widgets.some((w) => w.id === id)) add(spec.widgets, { ...anchor, type, options })
    } else {
      id = 'global_' + spec.global.length
      add(spec.global, { id, type, options })
    }
    if (['scope', 'spectrum', 'meter', 'spectrogram'].includes(type)) {
      pat = pat.fmap((value) => {
        const object = value && typeof value === 'object' ? value : { s: value }
        const prior = object.analyze ?? []
        return { ...object, analyze: [...new Set([].concat(prior, id))].slice(-16) }
      })
    }
    // Punchcard uses the eventual event, while piano roll captures values
    // before later transformations. Neither repeats a user query for drawing.
    return pat.withHap((hap) =>
      hap.withContext((context) => ({
        ...context,
        visuals: [
          ...(context.visuals ?? []),
          type === 'pianoroll' ? { id, snapshot: capture(hap.value) } : { id },
        ],
      })),
    )
  }
  for (const type of displays) {
    core.Pattern.prototype[type] = function (options) {
      return attach(this, type, options)
    }
    core.Pattern.prototype['_' + type] = function (id, options) {
      return attach(this, type, options, id)
    }
    bindings[type] = (arg) => (core.isPattern(arg) ? arg[type]() : (pat) => pat[type](arg))
  }
  return {
    bindings,
    paint: drawing.paint,
    instrument,
    record,
    sample(values) {
      inputs = values
    },
    describe() {
      if (!(spec.pointer || spec.keys.length || spec.widgets.length || spec.global.length || spec.devices)) return
      spec.sources = files
        .filter((f) => spec.widgets.some((w) => w.fileId === f.id))
        .map(({ id, code }) => ({ id, code }))
      return spec
    },
  }
}
