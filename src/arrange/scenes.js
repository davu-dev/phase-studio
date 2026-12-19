import { gridFor } from '../studio/conductor.js'
import { songEnd } from '../studio/transport.js'
import { addClip, newClip } from './placements.js'

export function appendTick(song) {
  const end = songEnd(song)
  return end ? gridFor(song).nextBar(end - 1) : 0
}

// Sections are launch suggestions, not document references. A saved scene
// of the same name takes precedence. Each source restarts just like a saved
// slot, with the most recent onset winning when two clips overlap.
export function sectionScenes(song) {
  const names = new Set((song.scenes ?? []).map(s => s.name.toLowerCase()))
  const frozen = new Set(song.clips.filter(c => c.frozenPrint).map(c => c.trackId))
  const candidates = song.clips.filter(c => !c.muted && c.beforeFreeze == null && !frozen.has(c.trackId))
    .sort((a, b) => b.start - a.start)
  const result = []
  for (const marker of [...(song.markers ?? [])].sort((a, b) => a.tick - b.tick)) {
    if (names.has(marker.name.toLowerCase())) continue
    const slots = new Map()
    for (const c of candidates) {
      if (slots.has(c.trackId) || c.start > marker.tick || c.start + c.length <= marker.tick) continue
      slots.set(c.trackId, { trackId: c.trackId, clipId: c.id })
    }
    if (!slots.size) continue
    names.add(marker.name.toLowerCase())
    result.push({ id: 'section:' + marker.id, name: marker.name, slots: [...slots.values()] })
  }
  return result
}

// Compile each source once. The worker receives only slot indices and the
// current launch bounds on each query. The project stays untouched until Keep.
export function scenePerformance(song, first, unit, start = appendTick(song)) {
  const grid = gridFor(song)
  const byId = new Map(song.clips.map(c => [c.id,c]))
  const clips = [], indices = new Map(), sources = new Map()
  for (const scene of song.scenes) {
    indices.set(scene.id,scene.slots.map(({trackId,clipId,patternId}) => {
      const key = JSON.stringify([trackId,clipId,patternId])
      if (!sources.has(key)) {
        const source = clipId ? byId.get(clipId) : newClip('',patternId,trackId,0,Number.MAX_SAFE_INTEGER)
        if (!source || source.frozenPrint || source.beforeFreeze != null || song.clips.some(c=>c.frozenPrint && c.trackId===trackId))
          throw Error('Restore frozen tracks or edit the affected scene before playing.')
        const id = 'slot-' + clips.length
        const offset = source.offset + (source.clock === 'song' ? source.start : 0)
        sources.set(key,clips.length)
        clips.push({...source,id,trackId,offset,clock:'local',start:0,muted:false})
      }
      return sources.get(key)
    }))
  }
  const bars = {'bar':1, '2 bars':2, '4 bars':4, '8 bars':8}[unit]
  const next = unit === 'beat' ? grid.nextBeat : at => grid.tick(grid.position(at).bar+bars)
  if (!indices.has(first)) throw Error('Choose a scene to launch.')
  const blocks = []
  let queued = first
  function queue(id) {
    if (!indices.has(id)) throw Error('Choose an existing scene.')
    queued = id
  }
  function windows(from,until) {
    const result = []
    // The render horizon is the commit point. A click during a worker
    // query queues the first boundary that has not already been scheduled.
    for (let tick = start + from; tick < start + until;) {
      let block = blocks.at(-1)
      while (!block || tick >= block.end) {
        const at = block?.end ?? start
        const id = queued ?? block.id
        queued = null
        block = {start:at,end:next(at),id,indices:indices.get(id)}
        if (!Number.isSafeInteger(block.end) || block.end <= at || blocks.length >= 16384)
          throw Error('Scene performance is full. Stop and save a shorter take.')
        blocks.push(block)
      }
      const end = Math.min(start+until,block.end)
      result.push({output:tick-start,range:{start:tick,end,launch:block},resume:false})
      tick = end
    }
    return result
  }
  function status(tick) {
    const block = blocks.findLast(b=>b.start<=tick)
    const upcoming = blocks.findLast(b=>b.start>tick && b.id!==block?.id)
    return {active:block?.id,queued:upcoming?.id ?? queued,at:upcoming?.start ?? blocks.at(-1)?.end}
  }
  function capture(tick,newId) {
    const edits = []
    let bytes = 0
    for (const block of blocks) {
      if (block.start > tick) break
      for (const i of block.indices) {
        const source = clips[i]
        const length = Math.min(block.end-block.start,source.length)
        const edit = addClip(song,{...source,start:block.start,length,id:newId()})
        bytes += JSON.stringify(edit).length
        if (bytes > 32000000 || edits.length >= 4096)
          throw Error('This take is too large. Record fewer scenes or shorter clips.')
        edits.push(edit)
      }
    }
    return edits
  }
  return {start,queue,windows,capture,status,song:{...song,loop:null,clips}}
}
