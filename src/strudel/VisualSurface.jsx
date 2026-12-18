import React, { useEffect, useRef, useState } from 'react'
import { Circle, Repeat2, Square } from 'lucide-react'
import { getInteractive, getPosition, setLiveControls } from '../engine.js'
import { bindControl, initialInputs, captureInputs, replayInputs } from '../platform/controlInputs.js'
import { attachVisual } from './visuals.js'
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
      const spec = getInteractive()?.spec
      if (spec !== previous) {
        previous = spec
        setRun(spec ? { spec, id: ++serial, defaults: initialInputs(spec) } : null)
      }
    }
    read()
    const timer = setInterval(read, 80)
    return () => clearInterval(timer)
  }, [playing])
  return playing ? run : null
}

export function Gestures({ run }) {
  const { spec, defaults } = run
  const [mode, setMode] = useState('idle')
  const take = useRef()
  const [warning, setWarning] = useState('')
  const send = (values) => {
    if (getInteractive()?.spec !== spec) return
    try {
      setLiveControls(values)
    } catch (e) {
      setWarning(e.message)
    }
  }
  useEffect(() => {
    if (mode !== 'replay') return bindControl(spec, { send })
  }, [mode, spec])
  useEffect(() => {
    if (mode === 'idle') return
    const start = getPosition()
    let frame
    if (mode === 'record') take.current = captureInputs(defaults, start)
    const replay = mode === 'replay' && replayInputs(take.current.changes, send)
    function tick() {
      const active = getInteractive()
      if (!active || active.spec !== spec) return
      const now = getPosition()
      if (replay ? replay(now - start) : take.current.sample(now, active.inputs))
        frame = requestAnimationFrame(tick)
      else setMode('idle')
    }
    tick()
    return () => {
      cancelAnimationFrame(frame)
      if (replay) send(Object.fromEntries(spec.keys.map((k) => [k.id, 0])))
    }
  }, [mode, spec])
  return (
    <div className="strudel-gestures">
      {warning && (
        <span role="status" title={warning}>
          Input limit
        </span>
      )}
      <button
        aria-label={mode === 'record' ? 'Finish gestures' : 'Record gestures'}
        title="Record mouse, key and widget gestures in memory until Stop or Update."
        aria-pressed={mode === 'record'}
        disabled={mode === 'replay'}
        onClick={() => setMode(mode === 'record' ? 'idle' : 'record')}
      >
        {mode === 'record' ? <Square /> : <Circle />}
        <span>{mode === 'record' ? 'Finish' : 'Gestures'}</span>
      </button>
      {take.current && mode !== 'record' && (
        <button
          aria-label={mode === 'replay' ? 'Stop gesture replay' : 'Replay gestures'}
          title="Replay the last gestures from the current position"
          aria-pressed={mode === 'replay'}
          onClick={() => setMode(mode === 'replay' ? 'idle' : 'replay')}
        >
          <Repeat2 />
        </button>
      )}
    </div>
  )
}
