// Only attach inputs requested by this played set. No raw key events or
// pointer coordinates enter a song or share link. Only explicit gesture
// takes include normalized control values.
export function bindControl(spec, { send, target = window, page = document }) {
  const controller = new AbortController()
  const options = { signal: controller.signal, passive: true }
  const held = new Map()
  const clamp = (n) => Math.max(0, Math.min(1, n))
  const release = () => {
    if (held.size) send(Object.fromEntries([...held.values()].map((key) => [key, 0])))
    held.clear()
  }
  if (spec.pointer) {
    let x, y
    function report() {
      const width = page.body.clientWidth || target.innerWidth
      const height = page.body.clientHeight || target.innerHeight
      if (x != null && width && height) send({ mousex: clamp(x / width), mousey: clamp(y / height) })
    }
    function move(e) {
      if (e.isPrimary === false) return
      x = e.clientX
      y = e.clientY
      report()
    }
    target.addEventListener('pointermove', move, options)
    target.addEventListener('pointerdown', move, options)
    target.addEventListener('resize', report, options)
  }
  if (spec.keys.length) {
    const keys = new Map(spec.keys.map(({ key, id }) => [key, id]))
    target.addEventListener(
      'keydown',
      (e) => {
        if (
          e.repeat ||
          e.isComposing ||
          e.target?.closest?.('dialog, input, textarea, [contenteditable=true]')
        )
          return
        const id = keys.get(e.key)
        if (!id) return
        held.set(e.code, id)
        send({ [id]: 1 })
      },
      options,
    )
    target.addEventListener(
      'keyup',
      (e) => {
        const id = held.get(e.code)
        if (!id) return
        held.delete(e.code)
        send({ [id]: 0 })
      },
      options,
    )
    target.addEventListener('blur', release, options)
    page.addEventListener('visibilitychange', release, options)
  }
  return () => controller.abort()
}

export function initialInputs(spec) {
  const values = spec.pointer ? { mousex: 0, mousey: 0 } : {}
  for (const key of spec.keys) values[key.id] = 0
  for (const widget of spec.widgets) {
    if (widget.value != null) values[widget.id] = widget.value
    if (widget.high != null) values[widget.id + '_hi'] = widget.high
  }
  return values
}

// Gesture recording is opt-in. Project state and permissioned
// device payloads are never copied into them.
export function captureInputs(defaults, start) {
  const changes = []
  const previous = {}
  function sample(time, values) {
    const patch = {}
    for (const key of Object.keys(defaults)) {
      const value = values[key] ?? defaults[key]
      if (value !== previous[key]) patch[key] = previous[key] = value
    }
    if (Object.keys(patch).length) changes.push({ offset: Math.max(0, time - start), patch })
    return changes.length < 4096
  }
  return { changes, sample }
}

export function replayInputs(changes, send) {
  let index = 0
  return (elapsed) => {
    while (index < changes.length && changes[index].offset <= elapsed) send(changes[index++].patch)
    return index < changes.length
  }
}

// Serialize by control order, not generated IDs. Changing a slider literal or
// adding beats can shift every later source offset between performances.
function layout(spec) {
  return [
    !!spec.pointer,
    spec.keys.map((k) => k.key),
    ...spec.widgets
      .filter((w) => w.value != null)
      .map((w) => (w.type === 'slider' ? [w.type, w.min, w.max, w.step] : [w.type, w.steps])),
  ]
}

export function saveGesture(name, spec, changes, duration) {
  const ids = Object.keys(initialInputs(spec))
  const take = {
    version: 1,
    name: name.trim(),
    controls: layout(spec),
    duration,
    changes: changes.map(({ offset, patch }) => ({
      offset,
      patch: Object.fromEntries(Object.entries(patch).map(([key, value]) => [ids.indexOf(key), value])),
    })),
  }
  loadGesture(take, spec)
  return take
}

// Imported files can only address the active run's declared numeric controls.
// No external device payloads, arbitrary control names, or code are accepted.
export function loadGesture(take, spec) {
  if (take?.version !== 1 || JSON.stringify(take.controls) !== JSON.stringify(layout(spec)))
    throw Error('This take needs a different set of controls.')
  const { name, duration, changes } = take
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 60 ||
    !Number.isFinite(duration) ||
    duration < 0 ||
    duration > 3600 ||
    !Array.isArray(changes) ||
    !changes.length ||
    changes.length > 4096
  )
    throw Error('Invalid gesture take.')
  const defaults = initialInputs(spec)
  const ids = Object.keys(defaults)
  const ranges = new Map(
    spec.widgets.flatMap((w) => [
      [w.id, w.type === 'slider' ? [w.min, w.max] : [0, 2 ** Math.min(32, w.steps) - 1]],
      [w.id + '_hi', [0, 2 ** (w.steps - 32) - 1]],
    ]),
  )
  let last = 0
  return {
    name,
    duration,
    changes: changes.map(({ offset, patch }, index) => {
      if (
        !Number.isFinite(offset) ||
        offset < last ||
        offset > duration ||
        !patch ||
        typeof patch !== 'object' ||
        (!index && (offset !== 0 || Object.keys(patch).length !== ids.length))
      )
        throw Error('Invalid gesture timing or initial state.')
      last = offset
      const values = {}
      for (const [slot, value] of Object.entries(patch)) {
        const key = ids[slot]
        const [min, max] = ranges.get(key) ?? [0, 1]
        if (
          !/^\d+$/.test(slot) ||
          !key ||
          !Number.isFinite(value) ||
          (value !== defaults[key] && (value < min || value > max)) ||
          (/^ui(Beat|Key)_/.test(key) && !Number.isInteger(value))
        )
          throw Error('Invalid gesture control value.')
        values[key] = value
      }
      return { offset, patch: values }
    }),
  }
}
