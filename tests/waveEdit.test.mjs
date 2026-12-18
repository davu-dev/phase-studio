import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addPoint, interval, movePoint, stroke, widestGap } from '../src/resample/waveEdit.js'

test('selection is end-exclusive, reversible and nonempty at the final frame', () => {
  assert.deepEqual(interval(3, 7, 10), [3, 7])
  assert.deepEqual(interval(7, 3, 10), [3, 7])
  assert.deepEqual(interval(10, 10, 10), [9, 10])
  assert.deepEqual(interval(0, 0, 1), [0, 1])
})

test('warp handles stay between their neighbors and preserve both ends', () => {
  const points = [{ x: .1, y: .15 }, { x: .4, y: .45 }, { x: .75, y: .8 }]
  const grid = { x: 100, y: 200 }
  const shifted = movePoint(points, 1, { x: .8, y: .1 }, grid)
  assert.ok(shifted[1].x < .75 && shifted[1].y > .15)
  assert.deepEqual(points[1], { x: .4, y: .45 })
  const start = addPoint(points, { x: 0, y: 1 }, grid).points[0]
  const end = addPoint(points, { x: 1, y: 0 }, grid).points.at(-1)
  assert.deepEqual(start, { x: .01, y: .145 })
  assert.deepEqual(end, { x: .99, y: .805 })
  assert.deepEqual(addPoint([], { x: .5, y: .5 }, { x: 1, y: 2 }).points, [])
})

test('envelope edits replace duplicate points while preserving the untouched sides', () => {
  const points = [{ x: 0, y: -36 }, { x: .1, y: 0 }, { x: .2, y: 6 }, { x: 1, y: 12 }]
  assert.equal(widestGap(points), .6)
  assert.deepEqual(addPoint(points, { x: .1, y: 2 }, false).points.map(p => p.y), [-36, 2, 6, 12])
  const swept = stroke(points, { x: .9, y: 3 }, { x: .1, y: -12 }, .02)
  assert.deepEqual(swept.points, [points[0], { x: .1, y: -12 }, { x: .9, y: 3 }, points[3]])
  assert.equal(swept.index, 1)
  assert.equal(stroke(points, points[1], { x: .11, y: 4 }, .02).points.length, 4)
})
