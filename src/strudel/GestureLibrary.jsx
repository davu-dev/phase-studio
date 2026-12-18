import React, { useRef, useState } from 'react'
import { Download, Play, Trash2 } from 'lucide-react'
import { Modal, IconButton } from '../ui'
import { download } from '../project.js'
import { saveGesture, loadGesture } from '../platform/controlInputs.js'

const maxBytes = 512 * 1024

function read(key) {
  const takes = JSON.parse(localStorage.getItem(key) || '[]')
  if (!Array.isArray(takes) || takes.some((t) => typeof t?.name !== 'string'))
    throw Error('Could not read your gesture library.')
  return takes
}

export default function GestureLibrary({ projectId, spec, take, onPlay, onClose }) {
  const key = 'phase.gestures.v1.' + projectId
  const file = useRef()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [takes, setTakes] = useState(() => {
    try {
      return read(key)
    } catch {
      return []
    }
  })

  function write(next) {
    if (next.length > 24) throw Error('Keep up to 24 takes per project. Export and remove a take first.')
    localStorage.setItem(key, JSON.stringify(next))
    setTakes(next)
    setName('')
    setError('')
  }

  function add(item) {
    if (new Blob([JSON.stringify(item)]).size > maxBytes) throw Error('Keep each gesture file under 512 KB.')
    const current = read(key)
    if (current.some((t) => t.name === item.name)) throw Error('A take already has this name.')
    write([item, ...current])
  }

  async function attempt(fn) {
    try {
      await fn()
    } catch (e) {
      setError(e.message)
    }
  }

  return (
    <Modal title="Gesture library" onClose={onClose} width={480}>
      <div className="gesture-library">
        <small>
          Saved in this browser for this project. Takes include pointer positions, declared keys and widget
          changes. Device takes include numeric inputs and their timing. Replay works with the device
          disconnected. Export a copy to move it between browsers.
        </small>
        {take && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              attempt(() => add(saveGesture(name, spec, take.changes, take.duration)))
            }}
          >
            <label className="field">
              Take name
              <input data-initial maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <button className="primary" disabled={!name.trim()}>
              Save take
            </button>
          </form>
        )}
        {error && <small role="alert">{error}</small>}
        {takes.map((item) => (
          <div className="gesture-item" key={item.name}>
            <span>
              <strong>{item.name}</strong>
              <small>{Number(item.duration).toFixed(1)} s{item.version === 2 && ' · Device take'}</small>
            </span>
            <IconButton
              title={'Play ' + item.name}
              onClick={() => attempt(() => onPlay(loadGesture(item, spec)))}
            >
              <Play />
            </IconButton>
            <IconButton
              title={'Export ' + item.name}
              onClick={() => download(item.name + '.gestures.json', JSON.stringify(item))}
            >
              <Download />
            </IconButton>
            <IconButton
              title={'Delete ' + item.name}
              onClick={() => {
                if (confirm('Remove “' + item.name + '” from this browser?'))
                  attempt(() => write(read(key).filter((t) => t.name !== item.name)))
              }}
            >
              <Trash2 />
            </IconButton>
          </div>
        ))}
        {!takes.length && <small>No saved takes yet. Record gestures and finish to save a take.</small>}
        <input
          hidden
          type="file"
          accept=".json"
          ref={file}
          aria-label="Gesture file"
          onChange={(e) => {
            const [upload] = e.target.files
            e.target.value = ''
            if (upload)
              attempt(async () => {
                if (upload.size > maxBytes) throw Error('Choose a gesture file under 512 KB.')
                const loaded = loadGesture(JSON.parse(await upload.text()), spec)
                add(saveGesture(loaded.name, spec, loaded.changes, loaded.duration))
              })
          }}
        />
        <button className="secondary" onClick={() => file.current.click()}>
          Import gesture file
        </button>
      </div>
    </Modal>
  )
}
