import { createStrudelSet, newFile, uid, checkLive } from '../../src/project.js'
import { encodeStereo } from '../../src/engine-encoding.js'
import { packSong } from '../../src/studio/bundle.js'
import { ingestWav } from '../../src/platform/media.js'
import { newClip } from '../../src/arrange/placements.js'

export async function finishSong() {
  const song = createStrudelSet('Sixteen bars',[
    newFile('keys.strudel','note("a3 e4 c4 e4").s("triangle").gain(.32).orbit(0)'),
    newFile('pulses.strudel','note("a2 ~ e2 ~").s("sine").gain(.4).orbit(1).duckorbit(0).duckdepth(.45)'),
    newFile('answer.strudel','note("e4 ~ g4 ~").gain(.3).csound("triangle")'),
  ])
  song.mode = 'arrange'
  song.bpm = 120
  const bar = 3840
  for (const [i,pattern] of song.patterns.entries()) {
    const start = i===2 ? 4*bar : 0
    song.clips.push(newClip(uid(),pattern.id,pattern.homeTrackId,start,16*bar-start))
  }
  const points = [0,4,8,12].map((beat,i)=>({tick:beat*bar,value:[200,1400,500,950][i],curve:'linear'}))
  song.lanes.push({id:uid(),targetId:song.tracks[0].id,parameter:'cutoff',points})
  song.tracks[0].delaySend = .15
  // A deterministic two-second line input. Include real media bytes in the backup.
  const take = Float32Array.from({length:96000},(_,i)=>.12*Math.sin(i*2*Math.PI*330/48000))
  const wav = encodeStereo({data:[take],rate:48000,format:'wav',normalize:false},()=>{})
  const {asset,bytes} = await ingestWav(await wav.arrayBuffer(),'Return.wav')
  song.assets.push(asset)
  const track = {...song.tracks[1],id:uid(),name:'Return'}
  song.tracks.push(track)
  song.clips.push({id:uid(),assetId:asset.id,trackId:track.id,start:8*bar,length:bar,offset:0,clock:'local',muted:false})
  checkLive(song)
  const bundle = await packSong(song,id=>id===asset.id?bytes:null)
  return {song,bundle,audio:bytes}
}
