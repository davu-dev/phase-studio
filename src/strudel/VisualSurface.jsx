import React, { useEffect, useRef, useState } from 'react'
import { Circle, FolderOpen, Repeat2, Square } from 'lucide-react'
import { getInteractive, getPosition, setLiveControls } from '../engine.js'
import { bindControl, initialInputs, captureInputs, replayInputs } from '../platform/controlInputs.js'
import { deviceLabels } from '../platform/gestureDevices.js'
import { Modal } from '../ui'
import { attachVisual } from './visuals.js'
import GestureLibrary from './GestureLibrary.jsx'
import './visuals.css'

export function VisualSurface({ spec }) {
  const ref = useRef()
  useEffect(() => attachVisual(ref.current, spec, spec.global), [spec])
  return (
    <canvas
      ref={ref}
      data-strudel-visual={spec.global[0].type}
      aria-label={'Strudel ' + spec.global.map((v) => v.type).join(', ')}
    />
  )
}

export function useControls(playing) {
  const [run, setRun] = useState(null)
  useEffect(() => {
    if (!playing) return setRun(null)
    let previous
    let serial = 0
    const read = () => {
      const { spec, plan } = getInteractive() ?? {}
      if (spec !== previous) {
        previous = spec
        setRun(spec ? { spec, plan, id: ++serial, defaults: initialInputs(spec) } : null)
      }
    }
    read()
    const timer = setInterval(read, 80)
    return () => clearInterval(timer)
  }, [playing])
  return playing ? run : null
}

// Reflect a replay in the rendered controls without generating editor edits.
function showGesture(patch) {
  if (!Object.keys(patch).some((id) => /^ui(Slider|Beat)_/.test(id))) return
  for (const el of document.querySelectorAll('.phase-editor [data-control]')) {
    const id = el.dataset.control
    if (el.type === 'range') {
      if (patch[id] != null) el.value = patch[id]
      continue
    }
    Array.from(el.children).forEach((button, i) => {
      const mask = patch[i < 32 ? id : id + '_hi']
      if (mask != null) button.setAttribute('aria-pressed', Boolean(mask & (1 << i)))
    })
  }
}

export function Gestures({ run, projectId }) {
  const [library, setLibrary] = useState(false)
  const [choose, setChoose] = useState(false)
  const { spec, defaults, plan } = run
  const timeline = plan.gestures
  const [mode, setMode] = useState(() => timeline.playing ? 'replay' : 'idle')
  const take = useRef(timeline.playing?.take)
  const capture = useRef()
  const recording = mode === 'record' || mode === 'device'
  const [warning, setWarning] = useState('')
  const send = (values) => {
    if (getInteractive()?.spec !== spec) return
    try {
      setLiveControls(values)
      if (mode === 'replay') showGesture(values)
    } catch (e) {
      setWarning(e.message)
    }
  }
  useEffect(() => {
    if (mode !== 'replay') return bindControl(spec, { send })
  }, [mode, spec])
  const finish = () => {
    if (mode === 'device') {
      const result = capture.current.finish()
      if (result?.changes.some((c) => Object.keys(c.devices ?? {}).length)) take.current = result
      else setWarning('No device values received. Check Connections and record again.')
      if (capture.current.error) setWarning(capture.current.error)
    }
    setMode('idle')
  }
  useEffect(() => {
    if (mode === 'idle') return
    setWarning('')
    const start = getPosition()
    let frame
    if (mode === 'device') capture.current = timeline.record(spec)
    if (mode === 'record') {
      take.current = captureInputs(defaults, start)
      take.current.sample(start, getInteractive()?.inputs ?? {})
    }
    const replay = mode === 'replay' && replayInputs(take.current.changes, send)
    const scheduled = replay && take.current.changes[0].devices &&
      (timeline.playing ?? timeline.replay(take.current))
    function tick() {
      const active = getInteractive()
      if (!active || active.spec !== spec) return
      const now = getPosition()
      let running
      if (mode === 'device') running = !capture.current.finished
      else if (replay) {
        // Only mirror editor controls here. The scheduler replays the device
        // take independently of animation frame rate and render throttling.
        const elapsed = now - (scheduled ? scheduled.start ?? Infinity : start)
        running = replay(elapsed) || elapsed < take.current.duration
      } else {
        take.current.duration = Math.min(3600, now - start)
        try {
          running = take.current.duration < 3600 && take.current.sample(now, active.inputs)
        } catch (err) {
          setWarning(err.message)
        }
      }
      if (running) frame = requestAnimationFrame(tick)
      else finish()
    }
    tick()
    return () => {
      cancelAnimationFrame(frame)
      timeline.stop()
      if (replay && spec.keys.length) send(Object.fromEntries(spec.keys.map((k) => [k.id, 0])))
    }
  }, [mode, spec])
  return (
    <div className="strudel-gestures">
      {warning && (
        <span role="status" title={warning} aria-label={warning}>
          Check inputs
        </span>
      )}
      <button
        aria-label={recording ? 'Finish gestures' : 'Record gestures'}
        title="Record declared controls. Finish and save to the library before Stop or Update."
        aria-pressed={recording}
        disabled={mode === 'replay'}
        onClick={() => recording ? finish() : spec.devices?.length ? setChoose(true) : setMode('record')}
      >
        {recording ? <Square /> : <Circle />}
        <span>{recording ? 'Finish' : 'Gestures'}</span>
      </button>
      {take.current && !recording && (
        <button
          aria-label={mode === 'replay' ? 'Stop gesture replay' : 'Replay gestures'}
          title="Replay the last gestures from the current position"
          aria-pressed={mode === 'replay'}
          onClick={() => setMode(mode === 'replay' ? 'idle' : 'replay')}
        >
          <Repeat2 />
        </button>
      )}
      <button
        title="Gesture library"
        aria-label="Gesture library"
        disabled={mode !== 'idle'}
        onClick={() => setLibrary(true)}
      >
        <FolderOpen />
      </button>
      {choose && (
        <Modal title="Record gestures" onClose={() => setChoose(false)} width={450}>
          <p>This code uses {spec.devices.map((d) => deviceLabels[d]).join(', ')}.</p>
          <p>Include these values from connected inputs in the take? A saved or exported take contains the values
            and their timing. Recording and replay never request device access.</p>
          {spec.devices.includes('midi') && <p>MIDI ports replay by number. Names and system messages stay private.</p>}
          <footer>
            {Object.keys(defaults).length > 0 && (
              <button className="secondary" onClick={() => { setChoose(false); setMode('record') }}>
                Editor controls only
              </button>
            )}
            <button className="primary" onClick={() => { setChoose(false); setMode('device') }}>
              Include device controls
            </button>
          </footer>
        </Modal>
      )}
      {library && (
        <GestureLibrary
          projectId={projectId}
          spec={spec}
          take={take.current}
          onClose={() => setLibrary(false)}
          onPlay={(loaded) => {
            take.current = loaded
            setLibrary(false)
            setMode('replay')
          }}
        />
      )}
    </div>
  )
}
