import React, { useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CodeXml,
  Copy,
  Download,
  Ellipsis,
  FilePlus2,
  Folder,
  Keyboard,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Play,
  Plus,
  Redo2,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
  VolumeX,
  WrapText,
  X,
  Braces,
  FileCode2,
  ArrowRightToLine,
} from 'lucide-react'
import { unzipSync, strFromU8 } from 'fflate'
import Editor from './Editor'
import Lab from './Lab'
import Bottom, { Transport } from './Console'
import Dialogs, { ExportMenu } from './Dialogs'
import { IconButton, MenuButton, Popover, Logo } from './ui'
import {
  storageKey,
  loadStudio,
  withStarter,
  createProject,
  restoreProject,
  exportProject,
  unique,
  cleanName,
  newFile,
  fileName,
  baseName,
  soundColors,
  mixLevel,
  mixFiles,
  replaceTempo,
  download,
  addSound,
  clamp,
} from './project'
import { play, stop, setMix, setVolume, getActiveEvents } from './engine'
import { recoverAudio } from './liveAudio'
import { newPatch, previewNote, stopPreview, setPreviewVolume, patchSlug, waveSamples } from './synth'

function MiniWave({ osc }) {
  const data = React.useMemo(() => waveSamples(osc, 40), [osc])
  return (
    <svg width="36" height="18" viewBox="0 0 40 18" className="mini-wave" aria-hidden="true">
      <polyline
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.65"
        points={Array.from(data, (y, i) => i + ',' + (9 - y * 7)).join(' ')}
      />
    </svg>
  )
}
function Minimap({ code, go }) {
  const lines = code.split('\n', 400)
  return (
    <button
      className="minimap"
      title="Jump to line"
      onClick={(e) =>
        go(
          Math.floor(
            (e.clientY - e.currentTarget.getBoundingClientRect().top - 10 + e.currentTarget.scrollTop) / 4,
          ) + 1,
        )
      }
    >
      <svg width="100" style={{ height: Math.min(1600, lines.length * 4) }}>
        {lines
          .slice(0, 400)
          .map((line, i) =>
            Array.from(line.matchAll(/\/\/.*|"[^"]+"|[\w$]+|\S/g), (m) => (
              <rect
                key={i + '-' + m.index}
                x={m.index * 1.34}
                y={i * 4}
                width={Math.max(0.8, m[0].length * 1.34 - 0.5)}
                height={2.3}
                rx=".4"
                fill={
                  m[0].startsWith('//')
                    ? '#777985'
                    : m[0][0] === '"'
                      ? '#85c5ac'
                      : /^\d/.test(m[0])
                        ? '#b199da'
                        : m[0].length > 1
                          ? '#edbf71'
                          : '#aeacb7'
                }
              />
            )),
          )}
      </svg>
    </button>
  )
}
const signature = (p) => JSON.stringify([p.files.map((f) => [f.id, f.code]), p.bpm, p.patches])
function initialStudio() {
  try {
    return loadStudio()
  } catch {
    return { ...withStarter(), recovery: true }
  }
}
function initialPrefs() {
  let data = {}
  try {
    data = JSON.parse(localStorage.getItem('phase.prefs')) || {}
  } catch {}
  return { wrap: innerWidth <= 820, font: 16, minimap: true, volume: 0.8, ...data }
}
export default function App() {
  const [studio, setStudio] = useState(initialStudio),
    [prefs, setPrefs] = useState(initialPrefs)
  const project = studio.projects.find((p) => p.id === studio.current)
  const { files, patches, active, open } = project
  const file = files.find((f) => f.id === active)
  const sound = patches.find((p) => p.id === project.sound) || patches[0]
  const [view, setView] = useState('editor'),
    [explorer, showExplorer] = useState(innerWidth > 820),
    [collapsed, collapse] = useState({})
  const [dialog, setDialog] = useState(null),
    [menu, setMenu] = useState(null),
    [toast, showToast] = useState(''),
    [saved, setSaved] = useState(true)
  const [cursor, setCursor] = useState({ line: 1, col: 1 }),
    [err, setError] = useState(null),
    [logs, setLogs] = useState([])
  const [panel, setPanel] = useState('Visualizer'),
    [expanded, setExpanded] = useState(false),
    [height, setHeight] = useState(Math.round(Math.min(295, innerHeight * 0.292)))
  const [performance, setPerformance] = useState(null),
    [pending, setPending] = useState(false)
  const ed = useRef(),
    toastTimer = useRef(),
    generation = useRef(0),
    panelRef = useRef()
  const playing = !!performance,
    dirty = playing && performance.key !== signature(project)
  const bpm = performance?.bpm || project.bpm
  const update = (changes) =>
    setStudio((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === project.id ? { ...p, ...(typeof changes === 'function' ? changes(p) : changes) } : p,
      ),
    }))
  const changeFile = (id, changes) =>
    update((p) => ({ files: p.files.map((f) => (f.id === id ? { ...f, ...changes } : f)) }))
  const notify = (message) => {
    showToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => showToast(''), 2800)
  }
  const log = (message, type = 'info', details = {}) =>
    setLogs((prev) => [
      ...prev.slice(-99),
      {
        time: new Date().toLocaleTimeString('en-GB'),
        message,
        type,
        fileId: details.fileId,
        line: details.line,
      },
    ])
  function save(manual = false) {
    try {
      if (studio.recovery) throw Error('Storage unavailable')
      localStorage.setItem(storageKey, JSON.stringify(studio))
      setSaved(true)
      if (manual) notify('Saved on this device')
    } catch {
      setSaved(false)
      if (manual) notify('Storage unavailable. Export a project backup.')
    }
  }
  useEffect(() => {
    save()
  }, [studio])
  useEffect(() => {
    try {
      localStorage.setItem('phase.prefs', JSON.stringify(prefs))
    } catch {}
    setVolume(prefs.volume)
    setPreviewVolume(prefs.volume)
  }, [prefs])
  useEffect(() => {
    document.title = project.name + ' · Phase'
  }, [project.name])
  useEffect(() => {
    const mq = matchMedia('(max-width:820px)')
    const handle = (e) => showExplorer(!e.matches)
    mq.addEventListener('change', handle)
    return () => mq.removeEventListener('change', handle)
  }, [])
  useEffect(() => {
    const levels = Object.fromEntries(files.map((f) => [f.id, mixLevel(f, files)]))
    setMix(levels)
  }, [files])
  useEffect(() => {
    const cleanup = () => {
      stop()
      stopPreview()
      setPerformance(null)
      setPending(false)
    }
    window.addEventListener('pagehide', cleanup)
    document.addEventListener('visibilitychange', recoverAudio)
    document.addEventListener('pointerup', recoverAudio, true)
    document.addEventListener('touchend', recoverAudio, true)
    return () => {
      cleanup()
      window.removeEventListener('pagehide', cleanup)
      document.removeEventListener('visibilitychange', recoverAudio)
      document.removeEventListener('pointerup', recoverAudio, true)
      document.removeEventListener('touchend', recoverAudio, true)
    }
  }, [])
  useEffect(() => {
    document.querySelector('.file-tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active, view])
  useEffect(() => {
    function keys(e) {
      if (dialog || e.defaultPrevented) return
      if (e.key === 'Escape') {
        if (menu) setMenu(null)
        else if (expanded) setExpanded(false)
        else if (innerWidth <= 820) showExplorer(false)
        return
      }
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key === 'enter') run()
      else if (key === '.') halt()
      else if (key === 's') save(true)
      else if (key === 'b') showExplorer(!explorer)
      else if (key === 'n' && e.shiftKey) createFile()
      else if (key === 'f' && view === 'editor' && file) ed.current?.find()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  function halt() {
    generation.current++
    stop()
    stopPreview()
    setPerformance(null)
    setPending(false)
    if (playing || pending) log('Playback stopped.')
  }
  function reportError(e) {
    setError(e)
    setPanel('Console')
    setExpanded(false)
    setView('editor')
    log(e.message, 'error', e)
    if (e.fileId) openFile(e.fileId, e.line)
  }
  async function run(p = project) {
    const n = ++generation.current
    setPending(true)
    try {
      const result = await play({
        files: mixFiles(p),
        bpm: p.bpm,
        patches: p.patches,
        onError: (e) => {
          setPerformance(null)
          reportError(e)
        },
        onWarning: (e) => {
          log(e.message, 'warn', e)
          notify(e.message)
        },
      })
      if (n !== generation.current) return
      setError(null)
      setPerformance({ bpm: result.bpm, key: signature(p) })
      log(
        (playing ? 'Updated' : 'Playing') + ' ' + p.name + ' · ' + Number(result.bpm.toFixed(2)) + ' BPM',
        'success',
      )
    } catch (e) {
      if (n === generation.current && e.name !== 'AbortError') reportError(e)
    } finally {
      if (n === generation.current) setPending(false)
    }
  }
  function setTempo(bpm) {
    const changes = replaceTempo(project, bpm)
    update(changes)
    if (playing && !dirty) run({ ...project, ...changes })
    else if (playing) notify('Update to apply this tempo with your edits.')
  }
  function toggleView(next) {
    if (next === 'lab' && !patches.length) {
      createSound()
      return
    }
    setView(next)
    if (innerWidth <= 820) showExplorer(false)
  }
  function changeProject(p, extra = {}) {
    halt()
    setLogs([])
    setError(null)
    setExpanded(false)
    setPanel('Visualizer')
    setView('editor')
    collapse({})
    setStudio({ ...studio, ...extra, current: p.id })
  }
  function nameAvailable(text, items, ignore) {
    const name = cleanName(text)
    if (items.some((f) => f.id !== ignore && f.name.toLowerCase() === name.toLowerCase()))
      throw Error('That name is already in use.')
    return name
  }
  function addProject(p) {
    changeProject(p, { projects: [...studio.projects, p] })
  }
  function projectDialog(kind) {
    const copy = kind === 'Duplicate',
      rename = kind === 'Rename',
      removing = kind === 'Delete'
    setDialog({
      title: kind + ' project',
      value: rename ? project.name : unique(copy ? project.name + ' copy' : 'Untitled', studio.projects),
      action: removing ? 'Delete' : rename ? 'Rename' : 'Create',
      remove: removing,
      hint: removing
        ? 'Delete “' +
          project.name +
          '” and all its code and sounds from this browser? This cannot be undone.'
        : '',
      confirm: (value) => {
        if (removing) {
          const remaining = studio.projects.filter((p) => p.id !== project.id)
          if (!remaining.length) remaining.push(createProject('Untitled'))
          changeProject(remaining[0], { projects: remaining })
          return
        }
        const name = nameAvailable(value, studio.projects, rename ? project.id : null)
        if (rename) update({ name })
        else addProject(copy ? { ...restoreProject(exportProject(project)), name } : createProject(name))
      },
    })
  }
  function openFile(id, line) {
    update((p) => ({ active: id, open: p.open.includes(id) ? p.open : [...p.open, id] }))
    setExpanded(false)
    toggleView('editor')
    if (line) requestAnimationFrame(() => ed.current?.goToLine(line))
  }
  function closeFile(id, remove = false) {
    const next = open.filter((k) => k !== id)
    const changes = {
      open: next,
      active: id === active ? next[open.indexOf(id)] || next.at(-1) || null : active,
    }
    if (remove) {
      halt()
      changes.files = files.filter((f) => f.id !== id)
      if (!changes.files.length) {
        const blank = newFile('main.strudel')
        changes.files = [blank]
        changes.open = [blank.id]
        changes.active = blank.id
      }
    }
    update(changes)
  }
  function appendFiles(list) {
    if (!list.length) throw Error('No Strudel files found.')
    const active = list[0].id
    update({ active, open: [...open, ...list.map((f) => f.id)], files: [...files, ...list] })
    collapse({ ...collapsed, files: false })
    toggleView('editor')
    setExpanded(false)
    requestAnimationFrame(() => ed.current?.focus())
  }
  function createFile(source) {
    const suggestion = source ? baseName(source.name) + ' copy.strudel' : 'pattern.strudel'
    setDialog({
      title: source ? 'Duplicate file' : 'New file',
      value: unique(suggestion, files, true),
      label: 'File name',
      action: 'Create',
      confirm: (value) => {
        appendFiles([newFile(nameAvailable(fileName(value), files), source?.code, files.length)])
      },
    })
  }
  function createSound(source) {
    setDialog({
      title: source ? 'Duplicate sound' : 'New sound',
      value: unique(source ? source.name + ' copy' : 'New Sound', patches),
      action: 'Create',
      confirm: (value) => {
        const name = nameAvailable(value, patches)
        const patch = addSound(source ? { ...source, name, slug: patchSlug(name) } : newPatch(name), patches)
        update({ patches: [...patches, patch], sound: patch.id })
        collapse({ ...collapsed, sounds: false })
        setView('lab')
        if (innerWidth <= 820) showExplorer(false)
      },
    })
  }
  function selectSound(id) {
    update({ sound: id })
    toggleView('lab')
  }
  function insert(text) {
    if (!file) {
      appendFiles([newFile(unique('pattern.strudel', files, true), text, files.length)])
      return
    }
    toggleView('editor')
    setExpanded(false)
    requestAnimationFrame(() => ed.current?.insert(text))
  }
  function useSound(patch) {
    const text = '$: note("c4 eb4 g4 bb4").s("' + patch.slug + '")'
    if (!file) {
      insert(text)
      return
    }
    // Appending a labeled pattern can silence an existing unlabeled REPL
    // expression. Give the sound its own file if this happens.
    if (file.code.trim() && !/^\s*\$:/m.test(file.code)) {
      const name = unique(patch.slug + '.strudel', files, true)
      appendFiles([newFile(name, text + '\n', files.length)])
      notify('Added ' + patch.name + ' to ' + name)
      return
    }
    changeFile(file.id, { code: (file.code.trim() ? file.code.trimEnd() + '\n\n' : '') + text + '\n' })
    toggleView('editor')
    setExpanded(false)
    requestAnimationFrame(() => ed.current?.goToLine(10000000))
    notify('Added ' + patch.name + ' to ' + file.name)
  }
  function fileMenu(f) {
    return (
      <>
        <button onClick={() => changeFile(f.id, { muted: !f.muted, solo: false })}>
          <VolumeX />
          {f.muted ? 'Unmute' : 'Mute'} layer
        </button>
        <button onClick={() => changeFile(f.id, { solo: !f.solo, muted: false })}>
          <AudioLines />
          {f.solo ? 'Unsolo' : 'Solo'} layer
        </button>
        <hr />
        <button
          onClick={() =>
            setDialog({
              title: 'Rename file',
              value: f.name,
              confirm: (v) => changeFile(f.id, { name: nameAvailable(fileName(v), files, f.id) }),
            })
          }
        >
          <Pencil /> Rename
        </button>
        <button onClick={() => createFile(f)}>
          <Copy /> Duplicate
        </button>
        <button onClick={() => download(f.name, f.code, 'text/plain')}>
          <Download /> Export file
        </button>
        <hr />
        <button
          className="remove"
          onClick={() =>
            setDialog({
              title: 'Delete file',
              hint: 'Delete “' + f.name + '” from this project? This cannot be undone.',
              remove: true,
              action: 'Delete',
              confirm: () => closeFile(f.id, true),
            })
          }
        >
          <Trash2 /> Delete
        </button>
      </>
    )
  }
  function soundMenu(s) {
    return (
      <>
        <button onClick={() => selectSound(s.id)}>
          <SlidersHorizontal />
          Edit in Sound Lab
        </button>
        <button onClick={() => useSound(s)}>
          <FilePlus2 />
          Add pattern
        </button>
        <button onClick={() => insert('.s("' + s.slug + '")')}>
          <ArrowRightToLine />
          Insert .s() at cursor
        </button>
        <hr />
        <button
          onClick={() =>
            setDialog({
              title: 'Rename sound',
              value: s.name,
              hint: 'The code name “' + s.slug + '” will stay the same so existing patterns keep playing.',
              confirm: (v) =>
                update({
                  patches: patches.map((p) =>
                    p.id === s.id ? { ...s, name: nameAvailable(v, patches, s.id) } : p,
                  ),
                }),
            })
          }
        >
          <Pencil />
          Rename
        </button>
        <button onClick={() => createSound(s)}>
          <Copy />
          Duplicate
        </button>
        <button onClick={() => download(s.slug + '.patch.json', JSON.stringify(s, null, 2))}>
          <Download /> Export sound
        </button>
        <hr />
        <button
          className="remove"
          onClick={() =>
            setDialog({
              title: 'Delete sound',
              hint: 'Delete “' + s.name + '”? Patterns using “' + s.slug + '” will lose this sound.',
              remove: true,
              action: 'Delete',
              confirm: () => {
                const rest = patches.filter((p) => p.id !== s.id)
                update({ patches: rest, sound: s.id === sound?.id ? rest[0]?.id : sound?.id })
                if (!rest.length) setView('editor')
              },
            })
          }
        >
          <Trash2 /> Delete
        </button>
      </>
    )
  }
  async function load(list) {
    if (list.reduce((a, f) => a + f.size, 0) > 4000000)
      throw Error('Choose less than 4 MB of code or sound files at a time.')
    const incoming = [],
      sounds = []
    let total = 0,
      entries = 0
    function readCode(name, code) {
      if (incoming.length >= 256) throw Error('Import up to 256 pattern files at once.')
      if (!/\.(strudel|m?js|txt)$/i.test(name))
        throw Error('Choose a .strudel, .js, .txt, .zip or Phase JSON file.')
      if (code.includes('\0')) throw Error('Expected plain text code.')
      incoming.push(
        newFile(unique(fileName(name), [...files, ...incoming], true), code, files.length + incoming.length),
      )
    }
    for (const f of list) {
      if (/\.json$/i.test(f.name)) {
        const data = JSON.parse(await f.text())
        if (data.type === 'phase-project') {
          if (list.length !== 1) throw Error('Import one project backup at a time.')
          const restored = restoreProject(data, studio.projects)
          addProject(restored)
          notify('Project restored')
          return
        }
        sounds.push(addSound(data, [...patches, ...sounds]))
      } else if (/\.zip$/i.test(f.name)) {
        const archive = unzipSync(new Uint8Array(await f.arrayBuffer()), {
          filter: (entry) => {
            if (!/\.(strudel|m?js|txt)$/i.test(entry.name) || entry.name.startsWith('__MACOSX')) return false
            if (++entries > 256) throw Error('Import up to 256 pattern files at once.')
            total += entry.originalSize
            if (total > 4000000) throw Error('This archive exceeds the 4 MB import limit.')
            return true
          },
        })
        for (const [name, bytes] of Object.entries(archive)) readCode(name.split('/').pop(), strFromU8(bytes))
      } else readCode(f.name, await f.text())
    }
    if (!incoming.length && !sounds.length) throw Error('No supported files found.')
    halt()
    if (sounds.length) {
      update({ patches: [...patches, ...sounds], sound: sounds[0].id })
      setView('lab')
      collapse({})
      if (innerWidth <= 820) showExplorer(false)
    }
    if (incoming.length) appendFiles(incoming)
    notify(
      'Imported ' +
        (incoming.length + sounds.length) +
        ' file' +
        (incoming.length + sounds.length > 1 ? 's' : ''),
    )
  }
  const contextMenu = (e, items) => {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const projectMenu = (
    <>
      <h4>Projects</h4>
      {studio.projects.map((p) => (
        <button
          key={p.id}
          className={project.id === p.id ? 'chosen' : ''}
          onClick={() => {
            if (project.id !== p.id) changeProject(p)
          }}
        >
          <Folder />
          {p.name}
          {p.id === project.id && <Check />}
        </button>
      ))}
      <button onClick={() => projectDialog('New')}>
        <Plus /> New project
      </button>
      <hr />
      <button onClick={() => projectDialog('Rename')}>
        <Pencil /> Rename project
      </button>
      <button onClick={() => projectDialog('Duplicate')}>
        <Copy /> Duplicate project
      </button>
      <button className="remove" onClick={() => projectDialog('Delete')}>
        <Trash2 /> Delete project
      </button>
    </>
  )
  function resize(e) {
    if (expanded || !panel) return
    e.preventDefault()
    const drag = (e) =>
      setHeight(
        clamp(
          panelRef.current.getBoundingClientRect().bottom - e.clientY,
          110,
          panelRef.current.clientHeight - 260,
        ),
      )
    const end = () => {
      window.removeEventListener('pointermove', drag)
      window.removeEventListener('pointerup', end)
    }
    window.addEventListener('pointermove', drag)
    window.addEventListener('pointerup', end)
  }
  const menuOf = (items, title) => (
    <MenuButton className="icon more" align="left" aria-label={title} title={title} menu={items}>
      <Ellipsis />
    </MenuButton>
  )
  const group = (key, title, add) => (
    <div className="group">
      <button
        aria-expanded={!collapsed[key]}
        onClick={() => collapse({ ...collapsed, [key]: !collapsed[key] })}
      >
        {collapsed[key] ? <ChevronRight /> : <ChevronDown />}
        {title}
      </button>
      <IconButton title={key === 'files' ? 'New file' : 'New sound'} onClick={add}>
        <Plus />
      </IconButton>
    </div>
  )
  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <Logo />
          <span>Phase</span>
        </div>
        <b className="divide" />
        <MenuButton className="project-selector" title="Projects" menu={projectMenu}>
          <Folder size={17} />
          <span>{project.name}</span>
          <ChevronDown size={15} />
        </MenuButton>
        <div className="modes switcher">
          <button
            className={view === 'editor' ? 'active' : ''}
            title="Code Editor"
            onClick={() => toggleView('editor')}
          >
            <CodeXml /> <span>Code Editor</span>
          </button>
          <button
            className={view === 'lab' ? 'active' : ''}
            title="Sound Lab"
            onClick={() => toggleView('lab')}
          >
            <AudioLines /> <span>Sound Lab</span>
          </button>
        </div>
        <div className="spacer" />
        <button className="import" title="Import" onClick={() => setDialog({ kind: 'import' })}>
          <Upload />
          <span>Import</span>
        </button>
        <MenuButton
          align="right"
          className="secondary export"
          title="Export"
          menu={<ExportMenu project={project} active={file} sound={sound} setDialog={setDialog} />}
        >
          <Download />
          <span>Export</span>
          <ChevronDown size={14} />
        </MenuButton>
        <b className="divide" />
        <IconButton title="Settings" onClick={() => setDialog({ kind: 'settings' })}>
          <Settings />
        </IconButton>
      </header>
      <main>
        {explorer && (
          <>
            <div className="scrim" onClick={() => showExplorer(false)} />
            <aside>
              <header>
                <h3>Explorer</h3>
                <div className="spacer" />
                <IconButton title="Hide explorer (⌘ B)" onClick={() => showExplorer(false)}>
                  <PanelLeftClose />
                </IconButton>
              </header>
              <div className="tree">
                {group('files', 'Patterns', () => createFile())}
                {!collapsed.files &&
                  files.map((f) => (
                    <div
                      key={f.id}
                      className={'tree-row ' + (active === f.id && view === 'editor' ? 'active' : '')}
                      style={{ '--track': f.color }}
                      onContextMenu={(e) => contextMenu(e, fileMenu(f))}
                    >
                      <button className="tree-item" onClick={() => openFile(f.id)}>
                        <FileCode2 />
                        <span>{f.name}</span>
                        {f.solo ? (
                          <small>S</small>
                        ) : (
                          mixLevel(f, files) === 0 && <VolumeX className="muted" size={13} />
                        )}
                      </button>
                      {menuOf(fileMenu(f), 'Options for ' + f.name)}
                    </div>
                  ))}
                <hr />
                {group('sounds', 'Sounds', () => createSound())}
                {!collapsed.sounds &&
                  patches.map((p, i) => (
                    <div
                      key={p.id}
                      className={
                        'tree-row sound-row ' + (p.id === sound?.id && view === 'lab' ? 'active' : '')
                      }
                      style={{ '--track': soundColors[i % soundColors.length] }}
                      onContextMenu={(e) => contextMenu(e, soundMenu(p))}
                    >
                      <button
                        className="audition"
                        title={'Preview ' + p.name}
                        onClick={() => {
                          const release = previewNote(p, p.slug === 'sub_drift' ? 41 : 60)
                          setTimeout(release, 550)
                        }}
                      >
                        <MiniWave osc={p.oscA} />
                        <Play size={13} fill="currentColor" />
                      </button>
                      <button
                        title={'Edit ' + p.name + ' in Sound Lab'}
                        className="tree-item"
                        onClick={() => selectSound(p.id)}
                      >
                        <span>{p.name}</span>
                      </button>
                      {menuOf(soundMenu(p), 'Options for ' + p.name)}
                    </div>
                  ))}
                {!collapsed.sounds && !patches.length && (
                  <button className="empty-sounds" onClick={() => createSound()}>
                    Create a sound
                  </button>
                )}
              </div>
              <div className="help-links">
                <button onClick={() => setDialog({ kind: 'reference' })}>
                  <BookOpen />
                  Strudel reference
                </button>
                <button onClick={() => setDialog({ kind: 'shortcuts' })}>
                  <Keyboard />
                  Keyboard shortcuts
                </button>
              </div>
            </aside>
          </>
        )}
        <div className="workspace" ref={panelRef}>
          <div className="transport-row">
            <IconButton
              className={'toggle-tree ' + (explorer ? 'opened' : '')}
              title="Show explorer (⌘ B)"
              onClick={() => showExplorer(!explorer)}
            >
              <PanelLeft />
            </IconButton>
            <Transport
              playing={playing}
              dirty={dirty}
              pending={pending}
              run={() => run()}
              halt={halt}
              bpm={bpm}
              tempo={project.bpm}
              setTempo={setTempo}
              volume={prefs.volume}
              setVolume={(volume) => setPrefs({ ...prefs, volume })}
            />
          </div>
          <div className={'code-view ' + (view !== 'editor' ? 'hidden' : '')}>
            <div className={'editor-space ' + (expanded ? 'hidden' : '')}>
              <div className="tabs">
                <div className="tab-scroll">
                  {open.map((id) => {
                    const f = files.find((f) => f.id === id)
                    if (!f) return null
                    return (
                      <div
                        key={id}
                        className={'file-tab ' + (active === id ? 'active' : '')}
                        style={{ '--track': f.color }}
                        onContextMenu={(e) => contextMenu(e, fileMenu(f))}
                      >
                        <button title={f.name} onClick={() => openFile(id)}>
                          <FileCode2 />
                          {f.name}
                        </button>
                        <IconButton title={'Close ' + f.name} onClick={() => closeFile(id)}>
                          <X />
                        </IconButton>
                      </div>
                    )
                  })}
                  <IconButton className="new-tab" title="New pattern (⌘ ⇧ N)" onClick={() => createFile()}>
                    <Plus />
                  </IconButton>
                </div>
                {file && (
                  <div className="tab-tools">
                    <IconButton title="Find and replace (⌘ F)" onClick={() => ed.current.find()}>
                      <Search />
                    </IconButton>
                    <MenuButton
                      title="Editor options"
                      aria-label="Editor options"
                      align="right"
                      className="icon"
                      menu={
                        <>
                          <button onClick={() => ed.current.undo()}>
                            <Undo2 /> Undo
                          </button>
                          <button onClick={() => ed.current.redo()}>
                            <Redo2 /> Redo
                          </button>
                          <button onClick={() => setPrefs({ ...prefs, wrap: !prefs.wrap })}>
                            <WrapText />
                            Word wrap {prefs.wrap && <Check />}
                          </button>
                          <hr />
                          {fileMenu(file)}
                        </>
                      }
                    >
                      <Ellipsis />
                    </MenuButton>
                  </div>
                )}
              </div>
              <div className={'edit-region ' + (!file ? 'hidden' : '')}>
                <Editor
                  file={file || files[0]}
                  onChange={(code) => {
                    if (file) {
                      changeFile(file.id, { code })
                      if (err?.fileId === file.id) setError(null)
                    }
                  }}
                  onCursor={setCursor}
                  onRun={() => run()}
                  onStop={halt}
                  onSave={() => save(true)}
                  patches={patches}
                  fontSize={prefs.font}
                  wrap={prefs.wrap}
                  error={err?.fileId === file?.id ? err : null}
                  ref={ed}
                  playing={playing && view === 'editor' && !expanded && !!file}
                  getActiveEvents={getActiveEvents}
                />
                {prefs.minimap && file && <Minimap code={file.code} go={(n) => ed.current?.goToLine(n)} />}
              </div>
              {!file && (
                <div className="empty-editor">
                  <Logo />
                  <h2>No open files</h2>
                  <button className="secondary" onClick={() => openFile(files[0].id)}>
                    Open {files[0].name}
                  </button>
                  <button onClick={() => createFile()}>
                    <Plus />
                    New file
                  </button>
                </div>
              )}
            </div>
            <Bottom
              panel={panel}
              setPanel={setPanel}
              height={height}
              resize={resize}
              expanded={expanded}
              setExpanded={setExpanded}
              logs={logs}
              clear={() => setLogs([])}
              files={files}
              onMix={(f, changes) => changeFile(f.id, changes)}
              playing={playing}
              goToFile={openFile}
            />
          </div>
          {view === 'lab' && sound && (
            <Lab
              key={sound.id}
              patch={sound}
              patches={patches}
              selectSound={selectSound}
              createSound={createSound}
              useSound={useSound}
              soundMenu={soundMenu}
              modal={!!dialog}
              change={(next) =>
                update((p) => ({ patches: p.patches.map((s) => (s.id === sound.id ? next : s)) }))
              }
            />
          )}
        </div>
      </main>
      <footer className="status">
        <span className={'readiness ' + (playing ? 'running' : err ? 'failed' : '')}>
          <i />
          {pending
            ? 'Loading'
            : playing
              ? dirty
                ? 'Playing · Edits pending'
                : 'Playing'
              : err
                ? 'Pattern error'
                : 'Ready'}
        </span>
        <b className="divide" />
        <span className={!saved ? 'failure' : ''}>
          <CheckCheck />
          {saved ? 'Saved in this browser' : 'Storage unavailable · Export a backup'}
        </span>
        <div className="spacer" />
        {view === 'editor' && file ? (
          <>
            <span>
              Ln {cursor.line}, Col {cursor.col}
            </span>
            <b className="divide" />
            <span className="spaces">Spaces: 2</span>
            <b className="divide spaces" />
            <span>
              <Braces />
              Strudel
            </span>
          </>
        ) : (
          <span>
            <AudioLines />
            {sound?.slug}
          </span>
        )}
      </footer>
      <Dialogs
        dialog={dialog}
        close={() => setDialog(null)}
        project={project}
        load={load}
        insert={insert}
        patches={patches}
        prefs={prefs}
        setPrefs={setPrefs}
        bpm={bpm}
        notify={notify}
      />
      {menu && (
        <Popover point={menu} onClose={() => setMenu(null)}>
          {menu.items}
        </Popover>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
