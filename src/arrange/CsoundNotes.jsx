import React, { useState } from 'react'
import { Modal } from '../ui.jsx'
import { editCsoundNote } from './csoundNotes.js'

export function CsoundNotes({ clip, apply }) {
  const [position, select] = useState(null)
  const [error, fail] = useState('')
  const close = () => { select(null); fail('') }
  if (position == null) return <button className="secondary" onClick={() => select(0)}>Edit Csound notes</button>
  const notes = clip.performance.events.flatMap((row,index) => row.csound ? [index] : [])
  const index = notes[Math.min(position, notes.length - 1)]
  const row = clip.performance.events[index]
  const { frequency, instrument, midi } = row.csound
  function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = form.get('instrument').trim()
    const payload = {
      index, instrument: /^\d+(\.\d+)?$/.test(name) ? Number(name) : name,
      frequency: Number(form.get('frequency')), seconds: Number(form.get('seconds')),
      duration: Number(form.get('duration')), midi: form.get('pitch') === 'midi',
    }
    if (form.get('gain') !== '') payload.gain = Number(form.get('gain'))
    try {
      editCsoundNote(clip.performance,payload)
      if (apply({ type:'csoundNote', targetId:clip.id, payload })) close()
    } catch (e) { fail(e.message) }
  }
  return <Modal title="Edit Csound notes" width={480} onClose={close}>
    <p>Times start at the beginning of the take. Changes affect this clip only.</p>
    <label>Note number <input type="number" min={1} max={notes.length} value={position + 1}
      onChange={e => { const n = e.target.valueAsNumber
        if (Number.isInteger(n) && n > 0 && n <= notes.length) { select(n - 1); fail('') }
      }}/> of {notes.length}</label>
    <form key={index} onSubmit={save}>
      <div className="csound-fields">
        <label>Start (s)<input required name="seconds" type="number" min="0" step="any" defaultValue={row.seconds}/></label>
        <label>Duration (s)<input required name="duration" type="number" min="0" step="any" defaultValue={row.duration}/></label>
        <label>Frequency (Hz)<input required name="frequency" type="number" min="0" step="any" defaultValue={frequency}/></label>
        <label>Gain<input name="gain" type="number" min="0" step="any" placeholder="Default" defaultValue={row.value.gain}/></label>
        <label>Instrument<input required name="instrument" defaultValue={instrument} maxLength={64}/></label>
        <label>Pitch and gain<select name="pitch" defaultValue={midi ? 'midi' : 'hz'}>
          <option value="hz">Hz and amplitude</option><option value="midi">MIDI and velocity</option>
        </select></label>
      </div>
      {error && <p role="alert" className="failure">{error}</p>}
      <footer className="score-actions"><button type="button" className="secondary" onClick={close}>Cancel</button>
        <button type="submit" className="primary">Apply note</button></footer>
    </form>
  </Modal>
}
