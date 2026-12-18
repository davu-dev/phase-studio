import React,{useRef,useEffect,useState} from 'react'
import { Modal } from '../ui.jsx'
import { renderSong } from '../engine.js'
import { songEnd } from '../studio/transport.js'
import { checkWavSize } from '../platform/media.js'

export default function Freeze({song,track,readAsset,sampleHost,close,save}) {
  const controller=useRef(null)
  const [progress,set]=useState(null),[error,fail]=useState('')
  useEffect(()=>()=>controller.current?.abort(),[])
  const length=songEnd(song)
  async function start() {
    const {signal}=controller.current=new AbortController()
    set(0);fail('')
    try {
      const warnings=[]
      const blob=await renderSong(song,{rawTrack:track.id,range:{start:0,end:length},readAsset,sampleHost,
        normalize:false,signal,onProgress:set,onPlan:p=>checkWavSize(44+p.frames*4),onWarning:e=>warnings.push(e.message)})
      if(warnings.length) throw Error(warnings[0])
      signal.throwIfAborted()
      await save(new File([blob],track.name.replace(/\.strudel$/i,'')+' frozen.wav',{type:'audio/wav'}),signal,{id:track.id,length})
      close()
    } catch(e) { if(!signal.aborted){fail(e.message);set(null)} }
  }
  return <Modal title="Freeze track" onClose={close}>
    <p>{track.name} · Render the arrangement to stereo WAV before the mixer. Your original clips stay in the project. Restore them in Mixer to edit them again.</p>
    <p>Keep the tempo fixed while frozen. Lower source levels if the recording clips.</p>
    {progress!=null && <progress max="1" value={progress}/>}
    {error && <p role="alert" className="failure">{error}</p>}
    <footer><button className="secondary" onClick={close}>Cancel</button>
      <button className="primary" disabled={progress!=null} onClick={start}>Freeze track</button></footer>
  </Modal>
}
