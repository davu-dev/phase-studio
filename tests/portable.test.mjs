import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unpackSong } from '../src/studio/bundle.js'
import { compileScore } from '../src/studio/score.js'
import { scoreInput } from '../src/studio/song.js'
import { renderPlan, scheduleWindow } from '../src/studio/transport.js'

test('sixteen bars restore in a host without a DOM, with the same score, automation, seek and original recording', async () => {
  const { finishSong } = await import('./fixtures/stage1.mjs')
  const { song, bundle, audio } = await finishSong()
  const restored = await unpackSong(bundle)
  assert.equal(restored.assets.length,1)
  assert.deepEqual(restored.assets[0].bytes,audio)
  assert.deepEqual(restored.song.patterns.map(p=>p.source),song.patterns.map(p=>p.source))
  assert.deepEqual(restored.song.lanes.map(l=>l.points),song.lanes.map(l=>l.points))
  assert.ok(restored.song.lanes.every(l=>restored.song.tracks.some(t=>t.id===l.targetId)))
  async function trace(input) {
    const score = await compileScore(scoreInput(input))
    const plan = renderPlan(input,score.bpm)
    assert.equal(plan.length * 60 * 44100 / (960 * score.bpm),1411200)
    const events = []
    for (let from=0;from<plan.length;from+=3840) {
      for (const w of plan.windows(from,from+3840)) {
        for (const e of scheduleWindow(plan,w,score.events(w.range,w.resume))) {
          events.push([e.start,e.duration,e.sourceFrame,e.value,e.csound,input.tracks.findIndex(t=>t.id===e.trackId)])
        }
      }
    }
    return events
  }
  const original = await trace(song)
  assert.ok(original.length>90)
  assert.ok(original.some(([start,,frame])=>start===16 && frame===0))
  assert.deepEqual(await trace(restored.song),original)
  const reopened = await compileScore(scoreInput(restored.song))
  const afterSeek = reopened.events({start:8*3840+960,end:9*3840},true)
  assert.ok(afterSeek.some(e=>e.sourceFrame===24000))
})
