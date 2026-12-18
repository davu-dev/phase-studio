import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleLibrary } from '../src/sampler/buffers.js'
import { extensionSource } from '../src/strudel/extensions/audio.js'
import { doughLibrary, discardDough, hasPreparedDough } from '../src/strudel/extensions/dough/host.js'
import { performancePlan } from '../src/strudel/performance.js'

// Model real frame counts without allocating hundreds of MiB for a test.
function setup(t) {
  const control = new AbortController()
  const Worker = globalThis.Worker
  globalThis.Worker = class {
    postMessage({duration,rate}) {
      const channel = {length:Math.ceil((duration + .03) * rate)}
      queueMicrotask(() => this.onmessage?.({data:{channels:[channel,channel]}}))
    }
    terminate() {}
  }
  t.after(() => {
    control.abort()
    if (Worker) globalThis.Worker = Worker
    else delete globalThis.Worker
  })
  const ctx = {
    sampleRate:96000,
    createBuffer(channels,length,rate) { return {length,duration:length/rate,copyToChannel(){}} },
    createBufferSource() { return {start(){},stop(){}} },
  }
  return {ctx,control}
}

function note(freq) {
  const recipe = {version:1,kind:'dough',params:{s:'sine',freq}}
  return {value:{s:'sine',_phaseExtension:recipe}, duration:29}
}

function trackBuffers(t) {
  const {ctx,control} = setup(t)
  let buffers = 0
  const prepare = doughLibrary(ctx,control.signal,() => {
    buffers++
    return () => buffers--
  })
  return {ctx,control,prepare,count:()=>buffers}
}

test('a long set can render more than 512 MiB of changing pitches as earlier notes end', async t => {
  const {ctx,control} = setup(t)
  const media = sampleLibrary(ctx,{},control)
  for (let i=0; i<60; i++) {
    const event = note(200+i)
    await media.preload([event])
    const source = extensionSource(ctx,event)(0,()=>{})
    source.node.onended()
  }
})

test('short notes release evictions at the 128-entry cache limit', async t => {
  const {ctx,control,prepare,count} = trackBuffers(t)
  for (let i=0; i<200; i++) {
    const event = {...note(100+i),duration:.1}
    await prepare(event)
    extensionSource(ctx,event)(0,()=>{}).node.onended()
  }
  assert.equal(count(),128)
  control.abort()
  assert.equal(count(),0)
})

test('evicted PCM stays charged until the last queued note or playing voice lets go', async t => {
  const {ctx,control,prepare,count} = trackBuffers(t)
  const first = note(180), repeat = note(180), next = note(190), last = note(200)
  await prepare(first)
  await prepare(repeat)
  const voice = extensionSource(ctx,first)(0,()=>{})
  await prepare(next)
  await prepare(last)
  assert.equal(count(),3)
  voice.node.onended()
  await prepare(repeat) // Preflighted notes are loaded again at scheduling time.
  assert.equal(count(),3)
  const replay = extensionSource(ctx,{...repeat})(1,()=>{})
  assert.equal(replay.node.buffer,voice.node.buffer)
  replay.stop(2)
  assert.equal(count(),3)
  replay.node.onended()
  assert.equal(count(),2)
  const active = extensionSource(ctx,next)(1,()=>{})
  control.abort()
  assert.equal(count(),1)
  active.node.onended()
  assert.equal(count(),0)
})

test('queued notes enforce the decoded sample limit and failed reservations can be retried', async t => {
  const {ctx,control} = setup(t)
  const media = sampleLibrary(ctx,{},control)
  const events = Array.from({length:25},(_,i)=>note(100+i))
  await media.preload(events.slice(0,24))
  await assert.rejects(media.preload([events[24]]),/512 MiB/)
  discardDough(events[0])
  discardDough(events[0])
  await media.preload([events[24]])
  await assert.rejects(media.preload([note(500)]),/512 MiB/)
})

test('control changes drop unscheduled Dough notes without discarding the upcoming onset', async t => {
  const {ctx,control} = setup(t)
  const media = sampleLibrary(ctx,{},control)
  const inputs = {slider:0}
  const program = {
    timing({reset,probe}) {
      const end = probe ? 2 : reset.seconds + .2
      const events = probe ? [.3,.7].map((seconds,i) => ({...note(100+i),seconds,gate:29})) : []
      return {events,changes:reset ? [reset] : [],cursor:{seconds:end,cycle:end}}
    },
  }
  const plan = await performancePlan(program,240,{inputs,readDevices:()=>undefined})
  await plan.next(.2)
  const future = await plan.preflight(1)
  await media.preload(future)
  const [current] = await plan.next(.2)
  inputs.slider = 1
  await plan.next(.2)
  assert.equal(hasPreparedDough(current),true)
  assert.equal(hasPreparedDough(future[1]),false)
  extensionSource(ctx,current)(0,()=>{}).node.onended()
})

test('failed buffer allocation and failed playback each return the reservation', async t => {
  const {ctx,control,prepare,count} = trackBuffers(t)
  const create = ctx.createBuffer
  ctx.createBuffer = () => { throw Error('Buffer allocation failed') }
  await assert.rejects(prepare(note(100)),/allocation failed/)
  assert.equal(count(),0)
  ctx.createBuffer = create
  const event = note(110)
  await prepare(event)
  await prepare(note(120))
  await prepare(note(130))
  ctx.createBufferSource = () => { throw Error('Source creation failed') }
  assert.throws(extensionSource(ctx,event),/creation failed/)
  assert.equal(count(),2)
  control.abort()
  assert.equal(count(),0)
})
