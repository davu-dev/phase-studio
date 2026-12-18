import React, { useState } from 'react'
import { Modal } from '../ui'
import { conflicts } from './profile.js'

export function SetWarning({ song }) {
  const names = conflicts(song)
  return (
    <>
      <p>
        Strudel runs JavaScript in file order. Even muted or unplaced files can run code and contact the network.
        Only run code you trust.
      </p>
      <p>Only connect devices you want the code to control.</p>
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
