import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Circle, Headphones, Mic, Square, Undo2 } from 'lucide-react'
import { Modal } from '../ui'
import { download, uid } from '../project'
import { playSong, stop } from '../engine'
import { gridFor } from '../studio/conductor'
import { secondsAt } from '../studio/time'
import { armInput, listInputs } from '../platform/input'
import { beginTake, listDrafts, discardTake, recoverTake } from './takes'
import { cue } from './session'
import './recorder.css'

export function RecordButton({ open, song, saved, busy, disabled }) {
  const [pending, setPending] = useState(0)
  useEffect(() => {
    if (busy) return
    let stale = false
    // Keep the recovery copy until the project and its WAV commit together.
    listDrafts(song.id).then(rows => {
      if (stale) return
      const linked = new Set(song.takes.map(t => t.id))
      setPending(rows.filter(t => !linked.has(t.id)).length)
      if (saved) for (const row of rows) {
        if (linked.has(row.id)) discardTake(row.id).catch(() => {})
      }
    }).catch(() => {})
    return () => { stale = true }
  }, [song.id, song.takes, saved, busy])
  return <button className="record-audio" aria-label="Record audio" onClick={open} disabled={disabled}
    title={disabled ? 'Stop playback before recording' : pending ? 'Recover an interrupted take' : 'Record audio from the playhead'}>
    <Circle fill="currentColor" /><span>Record</span>{pending > 0 && <b>{pending}</b>}
  </button>
}

function time(seconds) {
  const s = Math.round(Math.abs(seconds) * 10) / 10
  return Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0')
}

function release(session) {
  if (session.control.signal.aborted) return
  clearInterval(session.timer)
  session.control.abort()
  // Aborting the shared signal releases all armed inputs and previews.
  if (session.transport) stop()
}

function Peak({ label, peak }) {
  const level = peak ? Math.round(20 * Math.log10(peak)) : -Infinity
  return <div className="take-level">
    <div role="meter" aria-label={label} aria-valuemin="-60" aria-valuemax="0" aria-valuenow={Math.max(-60, level)}>
      <div style={{ width: Math.max(0, (60 + level) / .6) + '%' }} />
    </div>
    <span>{peak ? level : '−∞'} dB</span>
  </div>
}

export default function Recorder({ song, tick, initialTrack, readAsset, sampleHost, volume, close, save }) {
  const current = useRef(null)
  const [drafts, setDrafts] = useState([])
  const [phase, setPhase] = useState('idle')
  const [devices, setDevices] = useState([])
  const [device, setDevice] = useState('')
  const [other, setOther] = useState('')
  const [track, setTrack] = useState(initialTrack || '')
  const [name, setName] = useState('Take ' + (song.takes.length + 1))
  const [channels, setChannels] = useState('mono')
  const [count, setCount] = useState(0)
  const [click, setClick] = useState(false)
  const [monitor, setMonitor] = useState(false)
  const [overdub, setOverdub] = useState(false)
  const [offset, setOffset] = useState('0')
  const [error, fail] = useState('')
  const [message, inform] = useState('')
  const [peak, setPeak] = useState(0)
  const [secondPeak, setSecondPeak] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [tempo, setTempo] = useState(song.bpm)
  const idle = phase === 'idle', armed = phase === 'armed', active = phase === 'active'
  const mix = device === 'mix', split = !mix && channels === 'split'
  const grid = useMemo(() => gridFor(song, tempo), [song, tempo])
  const currentTick = active && elapsed > 0 ? grid.advance(tick, elapsed) : tick
  const { bar, beat, subtick } = grid.position(currentTick)
  const ready = idle || armed
  const waiting = active && elapsed < 0
  const separate = device && devices.length > 1 && !mix && !split
  const remainingBeats = Math.min(count * grid.meter(tick).numerator,
    Math.ceil(-elapsed / secondsAt(grid.beatTicks(tick), grid.bpm(tick))))

  function refresh() {
    listDrafts(song.id).then(rows => setDrafts(rows.filter(r => !song.takes.some(t => t.id === r.id))))
      .catch(e => fail(e.message))
  }
  useEffect(() => {
    refresh()
    const leave = () => {
      const session = current.current
      if (session) finish(session, 'Recording interrupted. Check the saved audio.')
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      const session = current.current
      current.current = null
      if (session) release(session)
    }
  }, [])

  function reset(session) {
    if (session !== current.current) return
    current.current = null
    release(session)
    setMonitor(false)
    setPeak(0)
    setSecondPeak(0)
    setElapsed(0)
    setPhase('idle')
  }
  function cancel() {
    const session = current.current
    if (!session) return
    reset(session)
    for (const take of session.takes) take.cancel().catch(e => fail(e.message))
  }
  function dismiss() {
    if (phase === 'saving') return
    if (active) return finish(current.current)
    cancel()
    close()
  }

  async function finish(session, reason) {
    if (!session || current.current !== session || session.finishing) return
    session.finishing = true
    if (!session.takes.length || session.input.context.currentTime <= session.origin) {
      cancel()
      if (reason) fail(reason)
      return
    }
    setPhase('saving')
    const end = session.input.context.currentTime
    const results = session.takes.map(t => t.finish(end))
    release(session)
    try {
      const takes = await Promise.all(results)
      if (current.current === session) save(takes, session.overdub, reason)
    } catch (e) {
      fail(e.message)
      refresh()
    } finally { reset(session) }
  }

  async function connect(discover) {
    if (current.current) return
    const session = { control: new AbortController(), takes: [] }
    current.current = session
    const signal = session.control.signal
    setPhase(discover ? 'finding' : 'arming')
    fail('')
    inform('')
    try {
      if (discover) {
        const choices = await listInputs(signal)
        signal.throwIfAborted()
        setDevices(choices.filter(d => d.id))
        setDevice(choices[0]?.id || '')
        setOther('')
        reset(session)
        return
      }
      const requested = mix || channels !== 'mono' ? 2 : 1
      const onLost = reason => finish(session, reason)
      const input = await armInput(device, requested, { signal, onLevel: setPeak, onLost })
      signal.throwIfAborted()
      session.input = input
      if (input.channels < requested) inform('Only one channel is available. This take will be mono.')
      if (separate && other) {
        try {
          const second = await armInput(other, 1, { signal, onLevel:setSecondPeak, onLost })
          signal.throwIfAborted()
          if (input.deviceId && input.deviceId === second.deviceId) {
            second.close()
            throw Error('The inputs refer to the same device.')
          }
          session.second = second
        } catch (error) {
          signal.throwIfAborted()
          setOther('')
          inform('Only the first input is armed. ' + error.message)
        }
      }
      setPhase('armed')
    } catch (e) {
      if (signal.aborted) return
      reset(session)
      fail(e.name === 'NotAllowedError' ? 'Microphone permission denied. Allow access to list inputs.' : e.message)
    }
  }

  async function record() {
    const session = current.current
    const { input, control } = session
    if (!Number.isSafeInteger(+offset) || Math.abs(+offset) > input.context.sampleRate)
      return fail('Use a whole-frame offset of up to one second in either direction.')
    fail('')
    setPhase('starting')
    session.overdub = overdub
    function recordPass(clock) {
      control.signal.throwIfAborted()
      const { context, bpm, mixBus } = clock
      if (mix) input.connectSource(mixBus)
      const origin = cue({ ...clock, grid: gridFor(song, bpm) }, count, click, control.signal, tick)
      session.origin = origin
      setTempo(bpm)
      const sources = split && input.channels === 2
        ? [{ input, channel:0, suffix:' L' }, { input, channel:1, suffix:' R' }]
        : [{ input, suffix:'' }]
      if (session.second) sources.push({ input:session.second, suffix:' B' })
      for (const [i, source] of sources.entries()) {
        session.takes.push(beginTake(source.input, {
          projectId: song.id, trackId: i ? uid() : track || uid(),
          name: (name.trim() || 'Take') + source.suffix,
          origin, tick, bpm, offsetFrames: +offset, channel:source.channel, arrangeTempoMap:song.tempoMap,
          onLimit: reason => finish(session, reason),
        }))
      }
      const update = () => setElapsed(context.currentTime - origin)
      update()
      session.timer = setInterval(update, 50)
      return origin
    }
    try {
      if (song.clips.length) {
        session.transport = true
        await playSong(song, {
          from: tick, loop: null, signal: control.signal, readAsset, sampleHost, recordPass,
          onError: e => finish(session, e.message),
          onWarning: e => inform(e.message),
        })
      } else {
        // An empty timeline has no backing audio. The armed input already
        // owns the studio clock, so the first take needs no language worker.
        const { context } = input
        const monitor = context.createGain()
        monitor.gain.value = volume
        monitor.connect(context.destination)
        control.signal.addEventListener('abort', () => monitor.disconnect(), { once: true })
        recordPass({ context, monitor, bpm: grid.bpm(tick) })
      }
      if (!control.signal.aborted) setPhase('active')
    } catch (e) {
      if (control.signal.aborted) return
      cancel()
      fail(e.message)
    }
  }

  async function recover(row) {
    setPhase('saving')
    fail('')
    try {
      const take = await recoverTake(row.id)
      if (take.offsetFrames >= take.frames) {
        take.offsetFrames = 0
        take.warnings.push('Recovered the short take without trimming.')
      }
      save([take], true, 'Recovered an interrupted take.')
    } catch (e) {
      fail(e.message)
      setPhase('idle')
      refresh()
    }
  }

  async function downloadDraft(row) {
    try {
      const { asset, bytes, warnings } = await recoverTake(row.id)
      download(asset.name, bytes, 'audio/wav')
      inform(warnings.join(' '))
    } catch (e) { fail(e.message) }
  }

  return <Modal title="Record audio" width={540} onClose={dismiss}>
    <div className="take-recorder">
      {idle && drafts.map(row => <div className="take-draft" key={row.id}>
        <span>{row.name}<small>Interrupted · {time(row.frames / row.sampleRate)}</small></span>
        <button className="secondary" onClick={() => downloadDraft(row)}>Save WAV</button>
        <button className="secondary" onClick={() => recover(row)}><Undo2 />Recover</button>
      </div>)}
      <div className="take-screen">
        <div className="take-time">
          <div>
            <strong role="status" className={active && !waiting ? 'take-live' : ''}>
              {waiting ? (count ? 'Counting in' : 'Starting…') : active ? 'Recording' : armed ? 'Armed' :
                ({ idle:'Ready', finding:'Finding inputs…', arming:'Connecting…', starting:'Preparing audio…', saving:'Saving…' })[phase]}
            </strong>
            <small>{waiting && count ? remainingBeats + (remainingBeats === 1 ? ' beat to start' : ' beats to start') :
              'Bar ' + bar + ' · Beat ' + (active ? beat : +(beat + subtick / grid.beatTicks(tick)).toFixed(2))} · {+grid.bpm(currentTick).toFixed(2)} BPM</small>
          </div>
          <output aria-live="off">{waiting ? '−' : ''}{time(elapsed)}</output>
        </div>
        <Peak label="Input peak" peak={peak} />
        {separate && other && <Peak label="Second input peak" peak={secondPeak} />}
      </div>
      <div className="take-fields">
        <label>Input source
          <select aria-label="Input source" disabled={!idle} value={device} onChange={e => { setDevice(e.target.value); setOther('') }}>
            <option value="">Default mic or line input</option>
            {devices.map(d => <option value={d.id} key={d.id}>{d.name}</option>)}
            <option value="mix" disabled={!song.clips.length}>Studio mix</option>
          </select>
        </label>
        <button className="secondary" disabled={!idle} onClick={() => connect(true)}>Find inputs</button>
        {separate && <label className="take-secondary">Second input · new mono track
          <select aria-label="Second input" disabled={!idle} value={other} onChange={e => setOther(e.target.value)}>
            <option value="">None</option>
            {devices.filter(d => d.id !== device).map(d => <option value={d.id} key={d.id}>{d.name}</option>)}
          </select>
        </label>}
        <label>Destination
          <select aria-label="Destination" disabled={!ready} value={track} onChange={e => setTrack(e.target.value)}>
            <option value="">New audio track</option>
            {song.tracks.map(t => <option value={t.id} key={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label>Channels
          <select aria-label="Channels" disabled={!idle || mix} value={mix ? 'stereo' : channels} onChange={e => setChannels(e.target.value)}>
            <option value="mono">Mono</option><option value="stereo">Stereo</option>
            <option value="split">Split L / R</option>
          </select>
        </label>
        <label>Take name<input disabled={!ready} maxLength={54} value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Count-in
          <select aria-label="Count-in" disabled={!ready} value={count} onChange={e => setCount(+e.target.value)}>
            <option value="0">Off</option><option value="1">1 bar</option><option value="2">2 bars</option>
          </select>
        </label>
      </div>
      <div className="take-options">
        <label><input type="checkbox" checked={click} disabled={!ready} onChange={e => setClick(e.target.checked)} />Click during take</label>
        {!mix && <label><input type="checkbox" checked={monitor} disabled={!armed && !active}
          onChange={e => {
            setMonitor(e.target.checked)
            current.current.input.monitor(e.target.checked, volume)
            current.current.second?.monitor(e.target.checked, volume)
          }} />
          <Headphones />Monitor input</label>}
        {track && <label><input type="checkbox" disabled={!ready} checked={overdub}
          onChange={e => setOverdub(e.target.checked)} />Overdub</label>}
      </div>
      <details>
        <summary>Recording offset · {offset || 0} frames</summary>
        <label>Recording offset (frames)<input type="number" step="1" value={offset} disabled={!ready}
          onChange={e => setOffset(e.target.value)} /></label>
        <small>Positive trims the start. Negative delays the clip. The original WAV stays intact.</small>
      </details>
      <small>{mix ? 'Records the stereo mix before monitor volume. The click is excluded.' :
        'Find inputs and Arm input request microphone access. Use headphones for the click and monitoring. Takes stay in this browser.'}
        {split && ' The right channel goes to a new track.'}
        {track && (overdub ? ' Overdub keeps earlier takes audible.' : ' New audio replaces overlapping takes. Originals remain available.')}
        {song.loop && ' Recording continues past the loop without repeating.'}
      </small>
      {message && <small>{message}</small>}
      {error && <p role="alert" className="failure">{error}</p>}
      <footer>
        {idle ? <button className="primary" onClick={() => connect(false)}><Mic />Arm input</button> :
          phase !== 'saving' && <>
            <button className="secondary" onClick={cancel}>{active ? 'Discard take' : armed ? 'Disarm' : 'Cancel'}</button>
            {armed && <button className="danger" onClick={record}><Circle fill="currentColor" />Record take</button>}
            {active && <button className="primary" disabled={waiting} onClick={() => finish(current.current)}><Square fill="currentColor" />Stop and save</button>}
          </>}
      </footer>
    </div>
  </Modal>
}
