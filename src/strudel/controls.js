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

export function installControls(core, tools, files) {
  let inputs = {}
  const spec = { pointer: false, keys: [], widgets: [], global: [], sources: [] }
  const inline = new Map()
  const keyIds = new Map()
  const aliases = (key) => core.keyAlias.get(key) ?? key
  const sliderId = (index, from) => 'uiSlider_' + index + '_' + from

  function add(list, item) {
    if (list.length >= 64) throw Error('Use at most 64 live controls or visualizations per set.')
    list.push(item)
    return item
  }
  function instrument(node, index, call) {
    if (node.type === 'Identifier' && /^mouse[xXyY]$/.test(node.name)) spec.pointer = true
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
    // Preserve the original mini pattern unless a control was actually
    // touched. Do not rewrite nested, repeated or computed beat patterns.
    if (name !== 'beat' || first?.callee?.name !== 'm' || !node.callee.property) return
    const raw = literal(first)
    const steps = literal(second)
    if (!Number.isInteger(steps) || steps < 1 || steps > 32 || !/^(?:~|\d+(?:,\d+)*)$/.test(raw)) return
    const chosen = raw === '~' ? [] : raw.split(',').map(Number)
    if (chosen.some((i) => i >= steps) || new Set(chosen).size !== chosen.length) return
    const from = first.arguments[1].value + 1
    const file = files[index]
    if (file.code.slice(from, from + raw.length) !== raw) return
    const id = 'uiBeat_' + index + '_' + from
    const value = chosen.reduce((mask, i) => mask + 2 ** i, 0)
    add(spec.widgets, { id, fileId: file.id, type: 'beat', from, to: from + raw.length, steps, value })
    node.arguments[0] = call('__phaseBeat', id, first, steps)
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
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(code.slice(range.from, range.to)))
        add(spec.widgets, { ...range, type: 'slider', min, max, step, value })
    }
    return core.ref(() => inputs[id] ?? value)
  }

  function __phaseBeat(id, original, count) {
    let previous, pattern
    return new core.Pattern((state) => {
      const mask = inputs[id]
      if (mask == null) return original.query(state)
      if (mask !== previous) {
        previous = mask
        const steps = Array.from({ length: count }, (_, i) => i).filter((i) => mask & (1 << i))
        pattern = steps.length ? core.stack(...steps.map((i) => core.pure(i))) : core.silence
      }
      return pattern.query(state)
    })
  }

  const keyHeld = (key) =>
    (Array.isArray(key) ? key : String(key).split(':')).every((k) => inputs[keyIds.get(aliases(k))] === 1)
  const mousex = core.signal((t, controls) => controls?.mousex ?? 0)
  const mousey = core.signal((t, controls) => controls?.mousey ?? 0)
  const bindings = {
    sliderWithID,
    slider: (value) => core.pure(value),
    __phaseBeat,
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
    if (type === 'scope' || type === 'spectrum') {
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
    instrument,
    record,
    sample(values) {
      inputs = values
    },
    describe() {
      if (!(spec.pointer || spec.keys.length || spec.widgets.length || spec.global.length)) return
      spec.sources = files
        .filter((f) => spec.widgets.some((w) => w.fileId === f.id))
        .map(({ id, code }) => ({ id, code }))
      return spec
    },
  }
}
