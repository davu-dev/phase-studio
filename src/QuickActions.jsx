import React, { useEffect, useId, useRef, useState } from 'react'
import {
  Activity, ArrowDownLeft, AudioLines, BookOpen, Cable, CodeXml, Download, Drum,
  FileCode2, FolderPlus, Infinity, Keyboard, LibraryBig, ListMusic, PanelsTopLeft,
  Mic, Piano, Plus, Search, Settings, SlidersVertical, Terminal, Upload,
} from 'lucide-react'
import { Modal } from './ui'

export default function QuickActions({
  arrange, close, files, sounds, openFile, selectSound, openTool, newFile, newVisual,
  newProject, switchMode, toggleView, panel, openRecorder, resample, editRecording,
}) {
  const [query, setQuery] = useState('')
  const [current, highlight] = useState(0)
  const list = useRef(null)
  const id = useId()
  const actions = [
    ['New code file', 'New pattern', Plus, newFile],
    ['Piano Roll', 'New pattern', Piano, () => newVisual('notes')],
    ['Drums', 'New pattern', Drum, () => newVisual('drums')],
    ['Modular composition', 'New pattern · Nodes · Hydra', Cable, () => openTool('modular')],
    ['Examples & patterns', 'Strudel', PanelsTopLeft, () => openTool('workspace')],
    ['Sound Lab', 'Instruments', AudioLines, () => toggleView('lab')],
    ['Sample library', 'Recordings & packs', LibraryBig, () => openTool('library')],
    ['Browse Strudel sounds', 'Preview samples, drums & synths', AudioLines, () => openTool('strudel-sounds')],
    ['Resample to Sound Lab', 'Render pattern, track or mix', AudioLines, resample],
    ...(editRecording ? [['Edit recording', 'Waveform & spectrum', Activity, editRecording]] : []),
    ['Editor', 'Workspace', CodeXml, () => toggleView('editor')],
    ['Live', 'Play unmuted patterns', Infinity, () => switchMode('live')],
    ['Arrange', 'Timeline', ListMusic, () => switchMode('arrange')],
    ...(arrange ? [['Scene launcher', 'Arrange', ListMusic, () => openTool('scenes')]] : []),
    ...(openRecorder ? [['Record audio', 'Mic, line or mix', Mic, openRecorder]] : []),
    ['Mixer', 'Levels & effects', SlidersVertical, () => panel('Mixer')],
    ['Visualizer', 'Playback', Activity, () => panel('Visualizer')],
    ['Console', 'Messages', Terminal, () => panel('Console')],
    ['New blank project', 'Strudel', FolderPlus, () => newProject('New')],
    ['New audio project', 'Timeline', FolderPlus, () => newProject('New audio')],
    ['Import', 'Files & projects', Upload, () => openTool('import')],
    ['Import MIDI', 'New arrangement', Upload, () => openTool('import-midi')],
    ['Export MIDI', 'Standard MIDI file', Download, () => openTool('export-midi')],
    ['Export audio', 'WAV or MP3', Download, () => openTool('audio')],
    ['Export composition code', 'Strudel', CodeXml, () => openTool('composition')],
    ['Connections', 'MIDI & devices', Cable, () => openTool('connections')],
    ['Settings', 'Studio', Settings, () => openTool('settings')],
    ['Strudel reference', 'Help', BookOpen, () => openTool('reference')],
    ['Studio walkthrough', 'Help · Tour', BookOpen, () => openTool('tour')],
    ['Keyboard shortcuts', 'Help', Keyboard, () => openTool('shortcuts')],
    ...files.map(f => [f.name, 'Open pattern', f.kind === 'notes' ? Piano : f.kind === 'drums' ? Drum : FileCode2, () => openFile(f.id)]),
    ...sounds.map(s => [s.name, 'Edit sound', AudioLines, () => selectSound(s.id)]),
  ]
  const term = query.trim().toLowerCase()
  const words = term.split(/\s+/)
  const results = actions.filter(([title, group]) => words.every(word =>
    (title + ' ' + group).toLowerCase().includes(word)))
  if (term) results.sort(([a], [b]) => Number(b.toLowerCase().startsWith(term)) - Number(a.toLowerCase().startsWith(term)))
  useEffect(() => {
    list.current?.children[current]?.scrollIntoView({ block: 'nearest' })
  }, [current, term])
  function run(index) {
    if (!results[index]) return
    close()
    results[index][3]()
  }
  function navigate(event) {
    if (event.nativeEvent.isComposing || !results.length) return
    if (event.key === 'Enter') run(current)
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp')
      highlight((current + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
    else return
    event.preventDefault()
  }
  return (
    <Modal title="Quick actions" width={520} onClose={close}>
      <label className="action-search">
        <Search />
        <input type="text" data-initial="" aria-label="Find an action, pattern or sound" placeholder="Find an action, pattern or sound"
          role="combobox" aria-controls={id} aria-expanded="true" aria-autocomplete="list" spellCheck={false}
          aria-activedescendant={results.length ? id + '-' + current : undefined}
          value={query} onChange={e => { setQuery(e.target.value); highlight(0) }} onKeyDown={navigate} />
      </label>
      <div id={id} role="listbox" className="action-results" ref={list} aria-label="Results">
        {results.map(([title, group, Icon], i) => (
          <button key={i} role="option" tabIndex={-1} id={id + '-' + i} aria-selected={i === current}
            onClick={() => run(i)}>
            <Icon /><span>{title}</span><small>{group}</small>{i === current && <ArrowDownLeft />}
          </button>
        ))}
      </div>
      {!results.length && <p role="status">No matches. Try a pattern name or a tool like Mixer.</p>}
    </Modal>
  )
}
