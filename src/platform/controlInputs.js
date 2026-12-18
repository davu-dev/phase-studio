// Only attach inputs requested by this played set. No raw key events or
// pointer coordinates enter a project, file export or share link.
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
  for (const widget of spec.widgets) if (widget.value != null) values[widget.id] = widget.value
  return values
}

// Gesture takes are ephemeral and opt-in. Project state and permissioned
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
