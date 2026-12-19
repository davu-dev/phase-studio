import { test } from 'node:test'
import assert from 'node:assert/strict'
import { glassRoom } from '../src/workshop/glassRoom.js'
import { checkDesign, targets } from '../src/workshop/model.js'

test('Glass Room survives patch serialization and insert reordering with all seven routes intact', () => {
  const rack = JSON.parse(JSON.stringify(glassRoom()))
  checkDesign(rack)
  assert.equal(rack.routes.length, 7)
  assert.equal(rack.rack.length, 5)
  rack.rack.unshift(rack.rack.splice(2,1)[0])
  checkDesign(rack)
  const to = targets(rack)
  assert.equal(to[rack.routes[1].target], '1 · Band-pass · Frequency (Hz)')
  assert.equal(glassRoom().rack[0].type, 'saturation')
})
