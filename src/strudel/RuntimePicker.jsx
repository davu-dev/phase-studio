import React, { useState } from 'react'
import { Modal } from '../ui'
import { conflicts, runtimePin } from './profile.js'

export function SetWarning({ song }) {
  const names = conflicts(song)
  return (
    <>
      <p>
        All files run JavaScript together, including muted and unplaced files. Code can contact the network. Only run
        code you trust.
      </p>
      <p>Strudel uses SuperDough for synths and effects. Load sample packs for recorded instruments. Only connect devices you want the code to control.</p>
      {!!names.length && (
        <p className="failure">
          Local sounds override Strudel names in this set. Running it uses your local versions of {names.join(', ')}.
        </p>
      )}
    </>
  )
}

export function TrustDialog({ song, confirm, close }) {
  const [mapped, setMapped] = useState(false)
  const conflict = conflicts(song).length > 0
  return (
    <Modal title="Run this Strudel set?" onClose={close}>
      <SetWarning song={song} />
      {conflict && (
        <label className="dialog-line">
          Use local sounds for these names
          <input type="checkbox" checked={mapped} onChange={(e) => setMapped(e.target.checked)} />
        </label>
      )}
      <footer>
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={conflict && !mapped} onClick={confirm}>
          Run trusted code
        </button>
      </footer>
    </Modal>
  )
}

export function RuntimePicker({ song, change, close }) {
  const strudel = song.profile === 'strudel'
  return (
    <Modal title="Project runtime" onClose={close}>
      <div className="switcher">
        <button
          className={!strudel ? 'active' : ''}
          aria-pressed={!strudel}
          onClick={() => (strudel ? change('phase') : close())}
        >
          Phase
        </button>
        <button
          className={strudel ? 'active' : ''}
          aria-pressed={strudel}
          onClick={() => (strudel ? close() : change('strudel'))}
        >
          Strudel
        </button>
      </div>
      <p>
        Phase runs each file separately. Strudel ({runtimePin.slice(0, 7)}) shares definitions and layers in file order.
      </p>
      <SetWarning song={song} />
      <small>Switching stops playback and keeps the source, tracks and arrangement. Switch back here or undo.</small>
      <footer>
        <button className="secondary" onClick={close}>
          Cancel
        </button>
      </footer>
    </Modal>
  )
}
