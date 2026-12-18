import { zipSync } from 'fflate'
import { mixTracks } from '../project.js'
import { encodeAudio } from '../platform/encode.js'

// One stereo pair per final bus. Print shared sends once. Evaluating the
// score once keeps random choices, keys and group compression coherent.
export function stemList(song) {
  const tracks=mixTracks(song)
  const stems=[...tracks.filter(t=>t.outputId==='master'),
    ...song.buses.filter(b=>tracks.some(t=>t.outputId===b.id))]
    .map(({id,name},i)=>({id,name:name||'Group '+(i+1)}))
  if(tracks.some(t=>t.reverbSend || t.delaySend) ||
      song.lanes.some(l=>['mixDelay','mixReverb'].includes(l.parameter)))
    stems.push({id:null,name:'Shared effects'})
  return stems
}

export async function encodeStems(buffer,stems,signal,progress) {
  const files={}
  for(const [i,stem] of stems.entries()) {
    const pair={sampleRate:buffer.sampleRate,numberOfChannels:2,getChannelData:c=>buffer.getChannelData(2*i+c)}
    const blob=await encodeAudio(pair,'wav',false,signal,p=>progress((i+p)/stems.length))
    const name=stem.name.replace(/\.strudel$/i,'').replace(/[^\p{L}\p{N} ._-]/gu,'_').slice(0,72)
    files[String(i+1).padStart(2,'0')+' '+name+'.wav']=new Uint8Array(await blob.arrayBuffer())
  }
  signal.throwIfAborted()
  return new Blob([zipSync(files,{level:0})],{type:'application/zip'})
}
