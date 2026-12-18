import { advancedPhrase, pitch, readPhrase } from '../visual/code.js'
import { sampleSounds } from '../sampler/instrument.js'

// Compare actual musical content, including drafts and shared helpers.
// Selecting a file or expanding the mixer does not invalidate a pass.
export function previewKey(song) {
  return JSON.stringify([song.id,song.bpm,song.tempoSource,song.tempoMap,song.meterMap,song.loop,song.clips,
    song.patterns.map(p=>[p.id,p.homeTrackId,p.source??p.phrase]),
    song.patches,song.instruments,song.sampleLocks,song.samplePacks,song.lanes])
}

export function readablePhrases(song) {
  const patches=[...song.patches,...sampleSounds(song.instruments)]
  const map=new Map()
  for(const pattern of song.patterns) {
    const phrase=pattern.kind==='code'?readPhrase(pattern.source,patches,song).phrase:pattern.phrase
    if(phrase && !advancedPhrase(phrase) && phrase.events.length) map.set(pattern.id,phrase)
  }
  return map
}

const maxMarks=2048
export function staticMarks(clip,phrase) {
  if(!phrase || clip.performance) return []
  const source=clip.offset+(clip.clock==='song'?clip.start:0)
  const result=[]
  // Start at the first visible repetition even for very distant placements.
  for(let at=-(source%phrase.length);at<clip.length&&result.length<maxMarks;at+=phrase.length) {
    for(const e of phrase.events) {
      const tick=at+e.tick
      if(tick<0 || tick>=clip.length) continue
      result.push({tick,duration:Math.min(clip.length-tick,e.duration),midi:e.midi,sound:e.sound})
      if(result.length===maxMarks) break
    }
  }
  return result
}

export function performanceMarks(clips,trace) {
  const byId=new Map(clips.map(c=>[c.id,c])), marks=new Map()
  if(!trace || trace.mode!=='arrange') return marks
  for(const e of trace.events) {
    const c=byId.get(e.clipId)
    if(!c?.patternId || (e.pass??0)!==(trace.pass??0) || e.elapsed || e.tick<c.start || e.tick>=c.start+c.length) continue
    const value=e.value
    let midi
    try {
      if(value.note!=null) midi=pitch(value.note)
      else if(value.freq>0) midi=69+12*Math.log2(value.freq/440)
    } catch { /* Non-pitched events get a percussion lane. */ }
    if(!marks.has(c.id)) marks.set(c.id,[])
    const rows=marks.get(c.id)
    if(rows.length<maxMarks) rows.push({tick:e.tick-c.start,duration:e.durationTicks,midi,sound:value.s??value.sound??'hit'})
  }
  return marks
}
