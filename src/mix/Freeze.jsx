import React, { useEffect, useRef, useState } from 'react'
import { Modal } from '../ui.jsx'
import { renderSong } from '../engine.js'
import { songEnd } from '../studio/transport.js'
import { checkWavSize } from '../platform/media.js'
import { baseName, unique } from '../project.js'

// Both actions print the dry signal so the track's mixer is applied just once.
export default function Freeze({ song, track, clipId, readAsset, sampleHost, close, save }) {
  const controller = useRef(null)
  const [progress, set] = useState(null), [error, fail] = useState('')
  useEffect(() => () => controller.current?.abort(), [])
  const clip = clipId && song.clips.find(c => c.id === clipId && c.patternId)
  const pattern = clip && song.patterns.find(p => p.id === clip.patternId)
  const action = clipId ? 'Render and repitch' : 'Freeze track'
  function cancel() {
    controller.current?.abort()
    close()
  }
  async function start() {
    if (controller.current) return
    const { signal } = controller.current = new AbortController()
    set(0)
    fail('')
    try {
      if (clipId && !clip) throw Error('Select a pattern clip and try again.')
      const warnings = []
      let bpm = song.bpm
      const range = clip ? { start:clip.start, end:clip.start + clip.length } : { start:0, end:songEnd(song) }
      // Preserve the placement clock, offset and captured events. Other clips
      // on this channel, including overlaps, must stay out of the recording.
      const source = clip ? { ...song, clips:[{ ...clip, muted:false }] } : song
      const blob = await renderSong(source, {
        rawTrack:clip ? clip.trackId : track.id, range, readAsset, sampleHost,
        normalize:false, signal, onProgress:set,
        onPlan(plan) {
          checkWavSize(44 + plan.frames * 4)
          if (clip && !song.tempoMap?.length) {
            bpm = plan.bpm
            if (!(bpm >= 30 && bpm <= 320))
              throw Error('Choose a tempo from 30 to 320 BPM before converting this pattern to audio.')
          }
        },
        onWarning:e => warnings.push(e.message),
      })
      if (warnings.length) throw Error(warnings[0])
      signal.throwIfAborted()
      const name = clip ? unique(baseName(pattern.name).slice(0, 55) + ' render.wav', song.assets, true)
        : track.name.replace(/\.strudel$/i, '') + ' frozen.wav'
      const data = clip ? { id:clip.id, revision:song.revision, bpm } : { id:track.id, length:range.end }
      await save(new File([blob], name, { type:'audio/wav' }), signal, data)
      close()
    } catch (e) {
      if (!signal.aborted) {
        controller.current = null
        fail(e.message)
        set(null)
      }
    }
  }
  return <Modal title={action} onClose={cancel}>
    {clipId ? <>
      <p>Render this placement of <strong>{pattern && baseName(pattern.name)}</strong> to audio in place.
        Your pattern and its other clips stay editable. Undo restores this placement.</p>
      {clip && song.patterns.some(p => p.kind === 'code') && !song.tempoMap?.length &&
        <p>If code sets the tempo, the project will keep that BPM after rendering.</p>}
      <p>Drag the right edge to stretch one pass. Longer plays lower and shorter plays higher.</p>
    </> : <>
      <p>{track.name} · Render the arrangement to stereo WAV before the mixer. Your original clips stay in the project. Restore them in Mixer to edit them again.</p>
      <p>Keep the tempo fixed while frozen. Lower source levels if the recording clips.</p>
    </>}
    {progress != null && <progress max="1" value={progress}/>}
    {error && <p role="alert" className="failure">{error}</p>}
    <footer><button className="secondary" onClick={cancel}>Cancel</button>
      <button className="primary" disabled={progress != null} onClick={start}>{action}</button></footer>
  </Modal>
}
