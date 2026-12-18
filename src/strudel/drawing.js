// Callback closures, the canvas and Hap objects stay in the same opaque
// worker as the set. The host requests at most one bitmap at a time.
export function installDrawing(core, attach) {
  let ctx, output
  const painters = []
  const drawings = new Map()
  const visible = {}
  let animation

  function getDrawContext() {
    if (!globalThis.OffscreenCanvas) throw Error('Drawing requires OffscreenCanvas support.')
    ctx ??= new OffscreenCanvas(960, 360).getContext('2d')
    if (!ctx) throw Error('Canvas 2D is unavailable in this browser.')
    return ctx
  }

  function check(callback) {
    if (typeof callback !== 'function' || callback.constructor.name === 'AsyncFunction')
      throw Error('Use a synchronous drawing callback.')
    if (painters.length + drawings.size >= 16) throw Error('Use at most 16 drawing callbacks.')
    if (!painters.length && !drawings.size && !animation) attach()
  }

  core.Pattern.prototype.onPaint = function (callback) {
    check(callback)
    painters.push(callback)
    return this
  }
  core.Pattern.prototype.draw = function (callback, { id = 1, lookbehind = 0, lookahead = 0 } = {}) {
    check(callback)
    if (![lookbehind, lookahead].every(Number.isFinite) || lookahead < 0 || Math.abs(lookbehind) + lookahead > 8)
      throw Error('Choose a drawing window of up to 8 cycles.')
    drawings.set(id, { callback, pattern: this, behind: Math.abs(lookbehind), ahead: lookahead })
    return this
  }
  core.Pattern.prototype.animate = function ({ callback, smear = 0.5, sync = false } = {}) {
    check(callback ?? (() => {}))
    animation = { pattern: this, callback, smear, sync }
    return core.silence
  }

  // Query only the newly visible edge, retaining real Haps for isActive,
  // endClipped, etc. No audio or onSchedule dispatch occurs here.
  function windowHaps(state, pattern, frame, behind, ahead) {
    const { cycle, inputs, cps } = frame
    const end = cycle + ahead
    const start = cycle - behind
    // A point query already includes the active onset. Always re-query
    // points, and invalidate predictive windows when a live input moves.
    const reset = !behind && !ahead || state.controls !== frame.controls ||
      state.until == null || state.until === 0 || end < state.until || end - state.until > 1
    const begin = reset ? Math.max(0, start) : state.until
    let haps = reset ? [] : state.haps.filter(hap => hap.endClipped >= start)
    if (end > begin || reset) {
      const next = pattern.queryArc(begin, end, { ...inputs, _cps: cps, propagateExceptions: true })
      haps = haps.concat(next.filter(hap => hap.whole && (reset || hap.hasOnset())))
    }
    if (haps.length > 4096) throw Error('Reduce the drawing window or pattern density.')
    state.controls = frame.controls
    state.until = end
    state.haps = haps
    return haps.slice()
  }

  function animate(frame) {
    const { pattern, callback, smear, sync } = animation
    const { width, height } = ctx.canvas
    const time = sync ? frame.cycle : frame.seconds
    ctx.fillStyle = 'rgba(32,0,16,' + (1 - Math.min(1, Math.max(0, smear))) + ')'
    ctx.fillRect(0, 0, width, height)
    const haps = pattern.queryArc(time, time, { ...frame.inputs, _cps: frame.cps, propagateExceptions: true })
    if (haps.length > 4096) throw Error('Reduce the animation density.')
    for (const hap of haps) {
      const { x = 0, y = 0, w = 0, h = 0, r, angle = 0, s, fill = 'darkseagreen' } = hap.value
      const dx = width * (1 - w), dy = height * (1 - h)
      const radians = angle * Math.PI * 2
      const left = r == null ? dx * x : dx * (1 + r * Math.cos(radians)) / 2
      const top = r == null ? dy * y : dy * (1 + r * Math.sin(radians)) / 2
      const value = { ...hap.value, x: left, y: top, w: width * w, h: height * h }
      ctx.fillStyle = fill
      if (s === 'rect') ctx.fillRect(left, top, value.w, value.h)
      if (s === 'ellipse') {
        ctx.beginPath()
        ctx.ellipse(left + value.w / 2, top + value.h / 2, value.w / 2, value.h / 2, 0, 0, Math.PI * 2)
        ctx.fill()
      }
      callback?.(ctx, value, hap)
    }
  }

  function paint(frame, pattern) {
    const { width, height, cycle } = frame
    if (!(width > 0 && width <= 2048 && height > 0 && height <= 1200 && Number.isFinite(cycle)))
      throw Error('Invalid drawing surface.')
    frame.controls = JSON.stringify([frame.cps, frame.inputs])
    const { canvas } = getDrawContext()
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    if (animation) animate(frame)
    for (const d of drawings.values())
      d.callback(windowHaps(d, d.pattern, frame, d.behind, d.ahead), cycle, cycle + d.ahead, d.pattern)
    if (painters.length) {
      const haps = windowHaps(visible, pattern, frame, 2, 2)
      for (const painter of painters) painter(ctx, cycle, haps, [-2, 2])
    }
    // Transfer a copy. Clearing the source would erase accumulated trails
    // and break references held by getDrawContext() across frames.
    if (output?.width !== width || output?.height !== height) output = new OffscreenCanvas(width, height)
    output.getContext('2d').drawImage(canvas, 0, 0)
    return output.transferToImageBitmap()
  }

  const bindings = { getDrawContext, ...core.createParams('x', 'y', 'w', 'h', 'angle', 'r', 'fill', 'smear') }
  return { bindings, paint }
}
