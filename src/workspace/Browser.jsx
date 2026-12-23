import React, { useEffect, useId, useRef, useState } from 'react'
import {
  AudioLines, BookOpen, Cable, ChevronDown, ChevronRight, CircleHelp, Compass, Ellipsis,
  Headphones, Keyboard, LibraryBig, PanelLeftClose, PanelsTopLeft, Play, Plus, Search,
  Square, VolumeX, Workflow, X,
} from 'lucide-react'
import { IconButton, MenuButton } from '../ui'
import { mixLevel, soundColors } from '../project'
import { previewEvent, previewNote, waveSamples } from '../synth'
import { sampleKey } from '../strudel/sampleRegistry'
import { secondsAt, ticksPerCycle } from '../studio/time'
import { previewWav } from '../platform/media'
import { musicalTags } from '../musicTags'
import { useOverviews } from '../sampler/RegionEditor'
import { ReturnIndicator } from '../strudel/Connections'
import { PatternIcon } from '../visual/CodePreview'
import './browser.css'

function MiniWave({ osc }) {
  const data = React.useMemo(() => waveSamples(osc, 40), [osc])
  return (
    <svg width="36" height="18" viewBox="0 0 40 18" className="mini-wave" aria-hidden="true">
      <polyline fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
        strokeWidth="1.65" points={Array.from(data, (y, i) => i + ',' + (9 - y * 7)).join(' ')} />
    </svg>
  )
}

const tabs = ['Project', 'Sounds', 'Samples']

function BrowserTabs({ id, tab, choose }) {
  function navigate(event, index) {
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0, End: tabs.length - 1,
    }[event.key]
    if (next == null) return
    event.preventDefault()
    choose(tabs[next])
    event.currentTarget.parentElement.children[next].focus()
  }
  return <div className="browser-tabs" role="tablist" aria-label="Browse project">
    {tabs.map((name, index) => (
      <button role="tab" key={name} id={id + name} aria-controls={id} aria-selected={name === tab}
        tabIndex={name === tab ? 0 : -1} onKeyDown={event => navigate(event, index)}
        onClick={() => choose(name)}>{name}</button>
    ))}
  </div>
}

function Options({ name, menu }) {
  return <MenuButton className="icon more" align="left" aria-label={'Options for ' + name}
    title={'Options for ' + name} menu={menu}><Ellipsis /></MenuButton>
}

function ItemName({ name, detail }) {
  return <span className="browser-item-name"><strong>{name}</strong><small>{detail}</small></span>
}

function recordingInfo(asset) {
  const { bpm, key } = musicalTags(asset)
  return [bpm && bpm + ' BPM', key, (asset.frames / asset.sampleRate).toFixed(2) + ' s'].filter(Boolean).join(' · ')
}

// Decode only the source under inspection. Peaks for other recordings can be released.
function SourcePreview({ asset, readAsset, mediaRevision, playing, audition }) {
  const peaks = useOverviews(readAsset, mediaRevision)
  const canvas = useRef(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let observer, closed = false
    peaks.read(asset).then(draw => {
      if (closed) return
      setMissing(!draw)
      if (!draw) return
      const el = canvas.current
      observer = new ResizeObserver(() => draw(el, 0, asset.frames))
      observer.observe(el)
    })
    return () => { closed = true; observer?.disconnect() }
  }, [peaks, asset])
  return <div className="browser-preview">
    <div>
      <Headphones />
      <ItemName name={asset.name} detail={missing ? 'Offline · Relink in Samples' : recordingInfo(asset)} />
      <IconButton title={playing ? 'Stop browser preview' : 'Play selected recording'}
        onClick={() => audition(asset)}>{playing ? <Square/> : <Play/>}</IconButton>
    </div>
    <canvas ref={canvas} hidden={missing} role="img" aria-label={'Source waveform for ' + asset.name}/>
  </div>
}

// Preview editable note data only. Never compile project code or run a sample
// registration as a side effect of selecting a browser row.
function playPhrase(phrase, bpm, audio, controller, finish) {
  const step = ticksPerCycle / (phrase.steps ?? 16)
  const notes = []
  for (const event of [...phrase.events].sort((a,b) => a.tick - b.tick)) {
    if (notes.length >= 96 || secondsAt(event.tick, bpm) >= 8) break
    // A sample or pack may trigger asynchronous loading or a one-shot that
    // cannot be released. Leave those patterns to the full transport.
    const key = sampleKey(event.sound, event.sample?.bank)
    if (audio.registry.has(key) || audio.local.has(key)) {
      audio.notify('This pattern uses samples. Open it and use Play to hear all its sounds.')
      finish()
      return
    }
    let { tick, duration, rolls = 1, chance = 1 } = event
    if (phrase.swing && tick % (2 * step) === step) {
      const delay = Math.min(phrase.length - tick - 1, Math.round(step * phrase.swing))
      tick += delay
      duration = Math.max(1, duration - delay)
    }
    if (Math.random() >= chance) continue
    for (let i = 0; i < rolls && notes.length < 96; i++) {
      const at = secondsAt(tick + i * duration / rolls, bpm)
      if (at >= 8) break
      notes.push({ event: { ...event, duration: duration / rolls }, at })
    }
  }
  if (!notes.length) {
    audio.notify('No notes in this preview. Open the pattern to hear the full part.')
    finish()
    return
  }
  const timers = new Set(), voices = new Set()
  function schedule(fn, seconds) {
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!controller.signal.aborted) fn()
    }, seconds * 1000)
    timers.add(timer)
  }
  controller.signal.addEventListener('abort', () => {
    for (const timer of timers) clearTimeout(timer)
    for (const release of voices) release()
    finish()
  }, { once: true })
  const end = Math.min(8, secondsAt(phrase.length, bpm))
  const started = performance.now()
  function trigger({ event, at }) {
    if (controller.signal.aborted || performance.now() - started > (at + .25) * 1000) return
    try {
      const release = previewEvent(event, audio)
      voices.add(release)
      schedule(() => { voices.delete(release); release() }, secondsAt(event.duration, bpm))
    } catch (err) {
      controller.abort()
      audio.notify(err.message)
    }
  }
  for (const note of notes) {
    if (controller.signal.aborted) return
    if (!note.at) trigger(note)
    else schedule(() => trigger(note), note.at)
  }
  schedule(() => controller.abort(), end)
}

function PatternPreview({ pattern, bpm, heard, toggle, color }) {
  const { phrase, kind } = pattern
  const notes = phrase.events.slice(0, 256)
  const pitches = notes.map(e => e.midi ?? phrase.kit?.indexOf(e.sound) ?? 0)
  const low = Math.min(...pitches)
  const span = Math.max(3, Math.max(...pitches) - low)
  return <div className="browser-preview browser-pattern" style={{ '--track':color }}>
    <div>
      <Headphones/>
      <ItemName name={pattern.name.replace(/\.strudel$/i,'')}
        detail={+bpm.toFixed(2) + ' BPM · ' + (kind === 'drums' ? 'Drum grid' : 'Piano roll')}/>
      <IconButton title={heard ? 'Stop selected pattern' : 'Play selected pattern'} disabled={!notes.length}
        onClick={() => toggle(pattern)}>{heard ? <Square/> : <Play/>}</IconButton>
    </div>
    <svg className="browser-notes" viewBox="0 0 200 32" preserveAspectRatio="none" aria-label="Pattern notes" role="img">
      {notes.map((e,i) => <rect key={i} x={e.tick / phrase.length * 200} y={28 - (pitches[i] - low) / span * 26}
        width={kind === 'drums' ? 2 : Math.max(1, e.duration / phrase.length * 195)} height="2.6" rx=".7"
        opacity={.35 + .65 * e.velocity}/>)}
    </svg>
    <small>Use + to place a clip in Arrange.</small>
  </div>
}

function Footer({ openTool, openDemo }) {
  return <div className="browser-footer">
    {openDemo && <button className="browser-demo" aria-label="Open Night Transit demo"
      title="Open the Night Transit demo project" onClick={() => openDemo()}>
      <AudioLines/><strong>Night Transit</strong><small>Demo</small><ChevronRight/>
    </button>}
    <div className="help-links">
      <button title="Examples &amp; patterns" aria-label="Examples &amp; patterns" onClick={() => openTool('workspace')}>
        <PanelsTopLeft/><span>Examples</span>
      </button>
      <button onClick={() => openTool('connections')} title="Connections" aria-label="Connections">
        <Cable/><ReturnIndicator/>
      </button>
      <MenuButton title="Help and shortcuts" aria-label="Help and shortcuts" up menu={<>
        <button onClick={() => openTool('tour')}><Compass /> Take the studio tour</button>
        <button onClick={() => openTool('reference')}><BookOpen /> Strudel reference</button>
        <button onClick={() => openTool('shortcuts')}><Keyboard /> Keyboard shortcuts</button>
        <button onClick={() => openTool('actions')}><Search /> Quick actions</button>
      </>}>
        <CircleHelp />
      </MenuButton>
    </div>
  </div>
}

export default function Browser({
  project, view, selected, sound, labSounds, voices, filter, setFilter, collapsed, collapse, searchGroups, setSearchGroups,
  createFile, createSound, contextMenu, fileMenu, soundMenu, openFile, selectSound, openTool, openDemo, toggleBrowser,
  placePattern, placeRecording, editRecording, notify, readAsset, mediaRevision, volume, playing, modal, capturing,
  cursor, splitter, audio, bpm = project.bpm,
}) {
  const { files, patterns, assets } = project
  const id = useId()
  const [tab, setTab] = useState('Project')
  const [audible, setAudible] = useState(null)
  const preview = useRef(null)
  const search = useRef(null)
  const results = useRef(null)
  const query = filter.trim().toLowerCase()
  const folded = query ? searchGroups : collapsed
  const toggleGroup = query ? setSearchGroups : collapse
  const matches = item => item.name.toLowerCase().includes(query)
  const recordings = assets.filter(a => a.format === 'wav' &&
    (matches(a) || a.tags?.some(tag => tag.toLowerCase().includes(query))))
  const matchedFiles = files.filter(matches)
  const matchedSounds = labSounds.filter(matches)
  const clip = view === 'timeline' && project.clips.find(c => c.id === selected)
  const activeFile = view === 'editor' ? project.active : clip?.patternId
  const previewAsset = recordings.find(a => a.id === (audible ?? clip?.assetId))
  const previewPattern = patterns.find(p => p.phrase && p.id === (audible ?? activeFile))
  const arrange = project.mode === 'arrange'
  const showFiles = tab === 'Project' && (!query || matchedFiles.length > 0)
  const showSamples = tab !== 'Sounds' && (recordings.length > 0 || (tab === 'Samples' && !query))
  const showSounds = tab !== 'Samples' && (!query || matchedSounds.length > 0)

  // A browser audition is independent of transport playback and held Lab keys.
  useEffect(() => {
    setAudible(null)
    const stop = () => preview.current?.abort()
    const escape = e => { if (e.key === 'Escape' || (e.key === '.' && (e.metaKey || e.ctrlKey))) stop() }
    const onControl = e => {
      if (e.target.closest?.('.transport .stop, .studio-nav button, .panel-tab, .browser-demo')) stop()
    }
    document.addEventListener('click', onControl, true)
    window.addEventListener('blur', stop)
    window.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('click', onControl, true)
      window.removeEventListener('blur', stop)
      window.removeEventListener('keydown', escape)
      stop()
    }
  }, [modal, playing, capturing, volume, filter, tab, view, selected, project.active, bpm])
  useEffect(() => { results.current.scrollTop = 0 }, [filter, tab])

  async function audition(asset) {
    preview.current?.abort()
    if (audible === asset.id) return
    const controller = new AbortController()
    preview.current = controller
    setAudible(asset.id)
    try {
      await previewWav(asset, readAsset, volume, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) notify(error.message)
    } finally {
      if (preview.current === controller) setAudible(null)
    }
  }
  function auditionPattern(pattern) {
    preview.current?.abort()
    if (audible === pattern.id || !pattern.phrase || !audio) return
    const controller = new AbortController()
    preview.current = controller
    setAudible(pattern.id)
    playPhrase(pattern.phrase, bpm, audio, controller, () => {
      if (preview.current === controller) setAudible(null)
    })
  }
  function playSound(patch) {
    preview.current?.abort()
    const voice = patch.assetId ? voices.find(v => v.slug === patch.slug) : patch
    if (!voice) return notify('This instrument is unavailable.')
    const release = previewNote(voice, patch.slug === 'sub_drift' ? 41 : 60)
    setTimeout(release, 550)
  }
  function group(key, title, addName, add) {
    return <div className="group">
      <button aria-expanded={!folded[key]} onClick={() => toggleGroup({ ...folded, [key]: !folded[key] })}>
        {folded[key] ? <ChevronRight /> : <ChevronDown />}{title}
      </button>
      <IconButton title={addName} onClick={add}><Plus /></IconButton>
    </div>
  }
  function place(item, add) {
    const where = arrange ? 'at the playhead' : 'at the start of Arrange'
    return <IconButton className="browser-place" title={'Place ' + item.name + ' ' + where}
      disabled={capturing} data-tip={capturing ? 'Finish capture before arranging.' :
        'Place ' + item.name + ' ' + where + (arrange ? '.' : '. This switches playback to Arrange.')}
      onClick={() => { preview.current?.abort(); add(item, cursor()) }}><Plus/></IconButton>
  }
  function updateFilter(value) {
    setFilter(value)
    setSearchGroups({})
  }

  return <aside aria-label="Project explorer" className="project-browser">
    {splitter}
    <div className="browser-title">
      <LibraryBig/>Browser
      <button className="quick-search" onClick={() => openTool('actions')} title="Quick actions" aria-label="Quick actions">
        <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
      </button>
      {toggleBrowser && <IconButton title="Collapse browser" onClick={toggleBrowser}><PanelLeftClose/></IconButton>}
    </div>
    <div className="filter-project">
      <Search/>
      <input type="search" aria-label="Filter project" ref={search}
        placeholder={tab === 'Project' ? 'Find sounds, patterns…' : tab === 'Sounds' ? 'Find sounds…' : 'Find samples or tags…'}
        value={filter} onChange={e => updateFilter(e.target.value)}/>
      {filter && <IconButton title="Clear project filter" onClick={() => { updateFilter(''); search.current.focus() }}><X/></IconButton>}
    </div>
    <BrowserTabs id={id} tab={tab} choose={setTab}/>
    <div ref={results} className="tree" role="tabpanel" id={id} aria-labelledby={id + tab}>
      {(tab !== 'Project' || query) &&
        <button className="browser-library" onClick={() => openTool('strudel-sounds', filter)}>
          <Headphones/>Browse Strudel sounds
        </button>}
      {query && !showFiles && !showSounds && !showSamples &&
        <p className="no-matches">No matches in {tab === 'Project' ? 'this project' : tab.toLowerCase()}.</p>}
      {showFiles && <>
        {group('files', 'Patterns', 'New code file', () => createFile())}
        {!folded.files && matchedFiles.map(file => {
          const pattern = patterns.find(p => p.id === file.id)
          const active = file.id === activeFile
          const heard = audible === file.id
          const graph = pattern.modular?.printed === pattern.source && !!pattern.modular
          const detail = graph ? 'Modular graph' : file.kind === 'notes' ? 'Piano roll' :
            file.kind === 'drums' ? 'Drum grid' : 'Strudel code'
          return <div className={'tree-row' + (active ? ' active' : '')} key={file.id}
            style={{ '--track':file.color }} onContextMenu={e => contextMenu(e, fileMenu(file))}>
            <button className="tree-item" aria-label={'Open pattern ' + file.name}
              aria-current={active ? 'page' : undefined} title={'Edit ' + file.name}
              onClick={() => openFile(file.id)}>
              {graph ? <Workflow/> : <PatternIcon kind={file.kind}/>}
              <ItemName name={file.name.replace(/\.strudel$/i, '') || file.name} detail={detail}/>
              {file.solo ? <small>S</small> : mixLevel(file, files) === 0 && <VolumeX className="muted"/>}
            </button>
            {audio && pattern.phrase && <IconButton className="browser-play" aria-pressed={heard}
              title={(heard ? 'Stop pattern ' : 'Play pattern ') + file.name}
              disabled={!pattern.phrase.events.length || capturing}
              data-tip={heard ? 'Stop this pattern preview' : 'Audition up to 8 seconds or 96 notes without changing playback.'}
              onClick={() => auditionPattern(pattern)}>{heard ? <Square/> : <Play/>}</IconButton>}
            {place(pattern, placePattern)}
            <Options name={file.name} menu={fileMenu(file)}/>
          </div>
        })}
      </>}
      {showSamples && <>
        {group('recordings', 'Recordings', 'Add recordings from Sample library', () => openTool('library'))}
        {!folded.recordings && recordings.map(asset => {
          const heard = audible === asset.id
          const active = asset.id === clip?.assetId
          return <div key={asset.id} className={'tree-row recording-row' + (active ? ' active' : '')}>
            <button className="tree-item" title={'Edit ' + asset.name + ' · Drag to a track in Arrange'}
              aria-label={'Edit source recording ' + asset.name} aria-current={active ? 'true' : undefined}
              draggable onDragStart={e => {
                e.dataTransfer.effectAllowed = 'copy'
                e.dataTransfer.setData('application/x-phase-sample', JSON.stringify([project.id, asset.id]))
              }} onClick={() => editRecording(asset)}>
              <AudioLines/><ItemName name={asset.name} detail={recordingInfo(asset)}/>
            </button>
            <IconButton title={(heard ? 'Stop audition of ' : 'Audition recording ') + asset.name}
              aria-pressed={heard} onClick={() => audition(asset)}>{heard ? <Square/> : <Play/>}</IconButton>
            {place(asset, placeRecording)}
          </div>
        })}
        {tab === 'Samples' && <button className="browser-library" onClick={() => openTool('library')}>
          <LibraryBig/>Browse sample library
        </button>}
      </>}
      {showSounds && <>
        {group('sounds', 'Sounds', 'New sound', () => createSound())}
        {!folded.sounds && labSounds.map((patch, i) => {
          if (!matches(patch)) return null
          const active = patch.id === sound?.id && view === 'lab'
          return <div key={patch.id} className={'tree-row sound-row' + (active ? ' active' : '')}
            style={{ '--track': soundColors[i % soundColors.length] }} onContextMenu={e => contextMenu(e, soundMenu(patch))}>
            <button className="audition" title={'Preview ' + patch.name} onClick={() => playSound(patch)}>
              {patch.assetId ? <AudioLines className="mini-wave"/> : <MiniWave osc={patch.oscA}/>}
              <Play size={13} fill="currentColor"/>
            </button>
            <button className="tree-item" aria-label={patch.name} title={'Edit ' + patch.name + ' in Sound Lab'}
              onClick={() => selectSound(patch.id)}>
              <span>{patch.name}</span>
            </button>
            <Options name={patch.name} menu={soundMenu(patch)}/>
          </div>
        })}
        {!folded.sounds && !labSounds.length &&
          <button className="empty-sounds" onClick={() => createSound()}>Create a sound</button>}
      </>}
    </div>
    {showSamples && previewAsset && <SourcePreview key={previewAsset.id} asset={previewAsset} readAsset={readAsset}
      mediaRevision={mediaRevision} playing={audible === previewAsset.id} audition={audition}/>}
    {audio && !capturing && showFiles && !previewAsset && previewPattern && matches(previewPattern) &&
      <PatternPreview pattern={previewPattern} bpm={bpm} heard={audible === previewPattern.id}
        toggle={auditionPattern} color={files.find(file => file.id === previewPattern.id)?.color}/>}
    <Footer openTool={openTool} openDemo={openDemo}/>
  </aside>
}
