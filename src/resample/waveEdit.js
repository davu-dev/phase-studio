export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))

// The right edge names the first frame outside the selection. A click on
// either edge of the recording still selects one complete frame.
export function interval(a, b, limit) {
  const start = clamp(Math.min(a, b), 0, limit - 1)
  return [start, clamp(Math.max(a, b), start + 1, limit)]
}

// Keep warp handles strictly ordered on both axes. The implicit source
// and destination endpoints stay pinned to the ends of the selection.
export function movePoint(points, index, point, warp) {
  const before = points[index - 1], after = points[index + 1]
  const bound = (key, value) => {
    if (warp) {
      const frames = warp[key]
      const lo = Math.round((before?.[key] ?? 0) * frames) + 1
      const hi = Math.round((after?.[key] ?? 1) * frames) - 1
      return lo <= hi ? clamp(Math.round(value * frames), lo, hi) / frames : null
    }
    const lo = before ? before[key] : -1
    const hi = after ? after[key] : 2
    const margin = Math.min(.000001, (hi - lo) / 3)
    return clamp(value, Math.max(0, lo + margin), Math.min(1, hi - margin))
  }
  const x = bound('x', point.x)
  const y = warp ? bound('y', point.y) : point.y
  if (x === null || y === null) return points
  return points.map((p, i) => i === index ? { x, y } : p)
}

export function addPoint(points, point, warp) {
  const i = points.findIndex(p => p.x >= point.x)
  const index = i < 0 ? points.length : i
  const next = [...points]
  if (next[index]?.x !== point.x) next.splice(index, 0, point)
  const moved = movePoint(next, index, point, warp)
  return moved === next ? { points, index: Math.max(0, index - 1) } : { points: moved, index }
}

// Redraw just the traversed section. Merge very close samples into a
// single knot to keep the curve editable even on a high-rate pointer.
export function stroke(points, previous, point, spacing) {
  const left = Math.min(previous.x, point.x), right = Math.max(previous.x, point.x)
  const replaced = points.filter(p => p.x < left || p.x > right)
  if (right - left >= spacing) replaced.push(previous)
  replaced.push(point)
  replaced.sort((a, b) => a.x - b.x)
  return { points: replaced, index: replaced.indexOf(point) }
}

export function widestGap(points) {
  const edges = [0, ...points.map(p => p.x), 1]
  let widest = 0, x = .5
  for (let i = 1; i < edges.length; i++) {
    const width = edges[i] - edges[i - 1]
    if (width > widest) { widest = width; x = edges[i] - width / 2 }
  }
  return x
}
