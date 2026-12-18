import React, { useState } from 'react'
import { ChevronDown, ChevronRight, Pencil } from 'lucide-react'
import { cleanName, uid } from '../project.js'
import { IconButton, Modal } from '../ui.jsx'

// Only change the order of rows projected onto the timeline.
export function folderRows({ folders = [], tracks }) {
  const groups = new Map(folders.map(folder => [folder.id, { folder, members: [] }]))
  const loose = []
  for (const track of tracks) (groups.get(track.folderId)?.members ?? loose).push(track)
  return [...groups.values()].flatMap(group =>
    group.folder.collapsed ? [group] : [group, ...group.members]).concat(loose)
}

export function FolderRow({ folder, members, clips, percent, toggle, edit }) {
  const { name, collapsed } = folder
  return <div className="folder-row">
    <div className="rail-label">
      <button title={name} aria-label={(collapsed ? 'Expand ' : 'Collapse ') + name}
        aria-expanded={!collapsed} onClick={toggle}>
        {collapsed ? <ChevronRight /> : <ChevronDown />}
        <strong>{name}</strong>
      </button>
      <IconButton title={'Edit folder ' + name} onClick={edit}><Pencil /></IconButton>
    </div>
    <div className="folder-lane">
      <span>{members.length} {members.length === 1 ? 'track' : 'tracks'}</span>
      {collapsed && members.map((track, i) => clips.filter(c => c.trackId === track.id).map(c =>
        <i key={c.id} style={{ background: track.color, left: percent(c.start), width: percent(c.length),
          top: i * 100 / members.length + '%', height: 100 / members.length + '%' }} />))}
    </div>
  </div>
}

export function TrackFolders({ song, folder, apply, close, failure }) {
  const { tracks, folders = [] } = song
  const [name, rename] = useState(folder?.name ?? '')
  const [members, setMembers] = useState(() => new Set(tracks.filter(t => folder && t.folderId === folder.id).map(t => t.id)))
  const [error, fail] = useState('')

  function commit(next, assignments = []) {
    if (apply({ type: 'folders', targetId: song.id, payload: { folders: next, assignments } })) close()
  }
  function save(e) {
    e.preventDefault()
    let label
    try { label = cleanName(name) } catch (e) { return fail(e.message) }
    const changed = { ...(folder ?? { id: uid(), collapsed: false }), name: label }
    const next = folder ? folders.map(f => f.id === folder.id ? changed : f) : [...folders, changed]
    const assignments = []
    for (const track of tracks) {
      const inside = track.folderId === changed.id
      if (members.has(track.id) !== inside)
        assignments.push({ trackId: track.id, folderId: inside ? null : changed.id })
    }
    commit(next, assignments)
  }
  return <Modal title={folder ? 'Edit track folder' : 'New track folder'} onClose={close}>
    <form onSubmit={save}>
      <label className="field">Folder name
        <input required data-initial maxLength={72} value={name} onChange={e => rename(e.target.value)} />
      </label>
      <p>Checked tracks move into this folder. Grouping leaves the mix and routing unchanged.</p>
      <div className="folder-members">
        {tracks.map(track => {
          const other = folders.find(f => f.id === track.folderId && f.id !== folder?.id)
          return <label key={track.id}>
            <input type="checkbox" aria-label={track.name} checked={members.has(track.id)} onChange={e => {
              const next = new Set(members)
              if (e.target.checked) next.add(track.id)
              else next.delete(track.id)
              setMembers(next)
            }} />
            <i style={{ background: track.color }} />
            {track.name}{other && <small>From {other.name}</small>}
          </label>
        })}
      </div>
      {(error || failure) && <p className="failure" role="alert">{error || failure}</p>}
      <footer className="score-actions">
        {folder && <button type="button" className="remove" title="Keep all tracks and clips"
          onClick={() => commit(folders.filter(f => f.id !== folder.id))}>Ungroup</button>}
        <button type="button" className="secondary" onClick={close}>Cancel</button>
        <button type="submit" className="primary">{folder ? 'Save folder' : 'Create folder'}</button>
      </footer>
    </form>
  </Modal>
}
