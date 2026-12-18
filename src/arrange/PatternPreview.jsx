import React,{useState,useMemo,useEffect} from 'react'
import { getPreviewTrace } from '../engine.js'
import { previewKey, readablePhrases, performanceMarks, staticMarks } from './previews.js'

export function usePreviews(song,playing,visible) {
  const key=useMemo(()=>visible?previewKey(song):null,[visible,song.id,song.bpm,song.tempoSource,song.tempoMap,song.meterMap,song.loop,song.clips,song.patterns,song.patches,song.instruments,song.sampleLocks,song.samplePacks,song.lanes])
  const phrases=useMemo(()=>visible?readablePhrases(song):new Map(),
    [visible,song.patterns,song.patches,song.instruments,song.sampleLocks,song.samplePacks])
  const [pass,set]=useState(null)
  useEffect(()=>{
    if(!visible) return
    let previous
    function read(){
      const trace=getPreviewTrace(key)
      const version=trace && [trace.events.length,trace.pass,trace.events.at(-1)?.tick].join('/')
      if(previous===version && version!=null) return
      previous=version
      set(trace?{key,partial:trace.truncated,marks:performanceMarks(song.clips,trace)}:null)
    }
    read()
    if(playing) {
      const id=setInterval(read,180)
      return ()=>clearInterval(id)
    }
  },[visible,key,playing,song.clips])
  return {phrases,pass:pass?.key===key?pass:null}
}

export function PatternPreview({clip,previews,label}) {
  const phrase=previews.phrases.get(clip.patternId)
  const fixed=useMemo(()=>staticMarks(clip,phrase),[clip,phrase])
  const last=previews.pass?.marks.get(clip.id)
  const marks=fixed.length?fixed:last
  if(!marks?.length) return <small>{label}</small>
  const notes=marks.map(m=>m.midi).filter(Number.isFinite)
  const low=Math.min(...notes),span=Math.max(4,Math.max(...notes)-low)
  const drums=[...new Set(marks.filter(m=>m.midi==null).map(m=>m.sound))]
  const kind=fixed.length?'Pattern':previews.pass.partial?'Last performance · partial':'Last performance'
  return <>
    <svg className="clip-notes" role="img" aria-label={kind+' · '+marks.length+' onsets'} data-onsets={marks.length}>
      {marks.map((m,i)=>{
        const note=Number.isFinite(m.midi)
        const y=note?85-80*(m.midi-low)/span:5+80*(drums.indexOf(m.sound)%5)/Math.max(1,Math.min(4,drums.length-1))
        return <rect key={i} x={100*m.tick/clip.length+'%'} y={y+'%'} rx="1"
          width={note?Math.max(.6,Math.min(100,92*m.duration/clip.length))+'%':3} height={note?2.3:3}/>
      })}
    </svg>
    <small>{fixed.length?label:kind}</small>
  </>
}
