import React, { useState } from 'react'
import { Modal } from '../ui'
import { conflicts } from './profile.js'
import { extensionNamesFor } from './extensions/review.js'

export function SetWarning({ song }) {
  const names = conflicts(song)
  const extensions = extensionNamesFor(song)
  return (
    <>
      <div className="script-warning" role="note" aria-label="Code safety">
        <strong>Only run code you trust.</strong>
        Strudel runs JavaScript in file order. Even muted or unplaced files can contact the network
        and control connected devices.
        {!!extensions.length && (
          <p>{extensions.join(' · ')}. Custom sounds use a limited audio graph. Include library
            source in this project. Phase will reject remote worklet and library imports.</p>
        )}
        <details>
          <summary>Review project source</summary>
          {song.patterns.filter(p => p.kind === 'code' && p.source.trim()).map(p => (
            <details key={p.id}>
              <summary>{p.name}</summary>
              <pre style={{overflow:'auto', maxHeight:220, whiteSpace:'pre-wrap', overflowWrap:'anywhere'}}>{p.source}</pre>
            </details>
          ))}
        </details>
      </div>
      {!!names.length && (
        <p className="failure">
          Local sounds take priority. This project will use your versions of {names.join(', ')}.
        </p>
      )}
    </>
  )
}

export function TrustDialog({ song, confirm, close }) {
  const [mapped, setMapped] = useState(false)
  const conflict = conflicts(song).length > 0
  return (
    <Modal title="Run this project’s code?" width={460} onClose={close}>
      <p><strong>{song.name}</strong> · {song.patterns.length} {song.patterns.length === 1 ? 'pattern' : 'patterns'}</p>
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
