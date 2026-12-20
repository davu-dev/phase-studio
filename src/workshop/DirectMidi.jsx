import React, { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { Cable, Circle } from 'lucide-react'
import { devices } from '../platform/devices.js'
import { liveContext, recoverAudio, releaseAudio } from '../liveAudio.js'
import { onPreviewStop } from '../synth.js'
import { keys } from './model.js'

function useMidi() {
  return useSyncExternalStore(devices.subscribe, devices.snapshot).connections.midi
}

export function MidiToggle({ problem, onEnable }) {
  const midi = useMidi()
  async function toggle() {
    if (!midi?.direct) {
      // Unlock Web Audio in the click, before the asynchronous MIDI grant.
      try {
        liveContext('midi')
        recoverAudio()
        releaseAudio('midi')
      } catch (error) { return problem(error.message) }
    }
    problem('')
    await devices.setDirectMidi(!midi?.direct)
    if (devices.snapshot().connections.midi?.direct) onEnable?.()
    if (!devices.snapshot().connections.midi) problem(devices.snapshot().message || 'MIDI is unavailable.')
  }
  return <button type="button" className="midi-toggle" aria-label="Direct MIDI"
    aria-pressed={!!midi?.direct} disabled={!!midi && !midi.ready} onClick={toggle}
    title="Play the selected Sound Lab instrument from your MIDI keyboard, even when stopped">
    <Cable/>Direct MIDI
  </button>
}

export function DirectMidi({ controller, patch, bpm, held, inactive, record, interrupt, problem, onEnable }) {
  const midi = useMidi()
  const input = midi?.direct && midi.input
  const latest = useRef()
  useLayoutEffect(() => { latest.current = { patch, bpm, interrupt, problem } })
  useLayoutEffect(() => {
    if (!input || inactive) return
    let leaving = false
    function reset() {
      monitor?.reset()
      controller.stop()
    }
    function stop() {
      reset()
      if (!leaving) latest.current.interrupt?.()
    }
    const monitor = devices.monitorMidi({
      down(key, note, velocity, time) {
        const { patch, bpm, problem } = latest.current
        try {
          controller.down(key, patch, note, velocity, bpm, time)
        } catch (error) {
          stop()
          problem(error.message)
        }
      },
      up: controller.up,
      stop,
    })
    const unsubscribe = onPreviewStop(reset)
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('blur', stop)
      unsubscribe()
      leaving = true
      monitor?.detach()
    }
  }, [controller, input, inactive])
  if (!midi?.direct && record) return null
  const notes = held.map(n => keys[n % 12] + (Math.floor(n / 12) - 1))
  return <div className="midi-input" role="group" aria-label="MIDI performance">
    {!record && <MidiToggle problem={problem} onEnable={onEnable}/>}
    {midi?.direct && <>
      <label><Cable/>Input
        <select aria-label="Direct MIDI input" value={midi.input}
          onChange={e => devices.select('input', e.target.value)}>
          <option value="">{midi.inputs.length ? 'Choose keyboard' : 'No inputs found'}</option>
          {midi.inputs.map(({ id, name }) => <option key={id} value={id}>{name || id}</option>)}
        </select>
      </label>
      <span className="midi-activity" data-held={!!notes.length}>
        {input ? notes.join(' · ') || 'Ready to play' : 'Connect or select a keyboard'}
      </span>
      {record && <button className="midi-record" disabled={!input} onClick={record}>
        <Circle/>Record MIDI
      </button>}
    </>}
  </div>
}
