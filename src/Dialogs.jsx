import { ReplSettings } from './strudel/ReplSettings.jsx'
import { stemList } from './mix/stems.js'
import { OfflineStatus } from './platform/OfflineStatus.jsx'
import { recordingAccept } from './platform/recordingImport'
import { exportRequirements } from './strudel/requirements.js'
import { conflicts } from './strudel/profile.js'
import { SetWarning } from './strudel/TrustDialog'
import { BundleDownloads, DependencyReport } from './sampler/Dependencies.jsx'
import { sampleDependencies, usesPacks } from './sampler/dependencies'
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
import {
  Download,
  FileCode2,
  FolderArchive,
  FolderOpen,
  Music2,
  Upload,
  AudioLines,
  Plus,
  SquareArrowOutUpRight,
} from 'lucide-react'
import { Modal } from './ui'
import { regionAt } from './sampler/regions'
import { download, exportProject, mixLevel, mixTracks, calculatedTempo, clamp, uid } from './project'
import { checkBackupLimits, runsPatterns } from './studio/song'
import { packSong, recoverSong } from './studio/bundle'
import Library from './sampler/Library'
import { renderSong, compositionReport, getPerformanceTrace } from './engine'
import { renderRange, sampleRate } from './studio/transport'
import { ticksPerCycle } from './studio/time'
import { gridFor } from './studio/conductor'
import { strToU8, zipSync } from 'fflate'
import { builtInSounds } from './synth'
import './dialogs.css'

function NameDialog({ dialog: d, close }) {
  const [value, set] = useState(d.value || ''),
    [err, fail] = useState('')
  return (
    <Modal title={d.title} onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          try {
            d.confirm(value.trim())
            close()
          } catch (e) {
            fail(e.message)
          }
        }}
      >
        {d.hint && <p>{d.hint}</p>}
        {!d.remove && (
          <label className="field">
            {d.label || 'Name'}
            <input
              data-initial=""
              autoFocus
              required
              maxLength="64"
              value={value}
              onChange={(e) => set(e.target.value)}
            />
          </label>
        )}
        {err && <p className="failure">{err}</p>}
        <footer>
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button className={d.remove ? 'danger' : 'primary'} type="submit">
            {d.action || 'Save'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
const editorPresets = {
  studio: {font:16, spaces:2, wrap:false, minimap:true, lineNumbers:true, activeLine:true},
  compact: {font:13, spaces:2, wrap:true, minimap:false, lineNumbers:true, activeLine:true},
  performance: {font:20, spaces:2, wrap:true, minimap:false, lineNumbers:false, activeLine:false},
}
const shortcuts = {
  Studio: [
    ['Quick actions', '⌘ K'],
    ['Play or update', '⌘ Enter'],
    ['Stop playback', '⌘ .'],
    ['Save project', '⌘ S'],
    ['New code file', '⌘ ⇧ N'],
    ['Undo or redo', '⌘ Z / ⌘ ⇧ Z'],
    ['Toggle explorer', '⌘ B'],
    ['Focus workspace outside typing or playing keys', 'F'],
    ['Restore workspace', 'Escape'],
    ['Zoom a grid or waveform at the pointer', 'Alt + scroll'],
    ['Resize focused divider', 'Arrow keys'],
    ['Reset focused divider', 'Home'],
  ],
  'Arrange': [
    ['Repeat selected clip', 'R'],
    ['Repitch audio or render a pattern clip', 'Shift + R'],
    ['Switch audio edge behavior', 'Alt + drag edge'],
    ['Split at playhead', 'S'],
    ['Duplicate at playhead', 'D'],
  ],
  'Code editor': [
    ['Find and replace', '⌘ F'],
    ['Toggle line comment', '⌘ /'],
    ['Show completions', 'Ctrl Space'],
    ['Play or update', 'Alt Enter'],
    ['Stop playback', 'Alt .'],
    ['Jump to the previous or next $', 'Alt Q / Alt W'],
  ],
  'Notes and drums': [
    ['Move notes or focus a step', 'Arrow keys'],
    ['Resize notes', 'Shift + ← / →'],
    ['Select all notes in Piano Roll', '⌘ A'],
    ['Remove notes or a drum hit', 'Delete'],
  ],
  'Sound Lab': [['Play the keyboard', 'A – K, W E T Y U']],
}

function Shortcuts({ close }) {
  const [query, setQuery] = useState('')
  const apple = /Mac|iPhone|iPad/.test(navigator.platform)
  const modifier = apple ? '⌘' : 'Ctrl'
  const filter = query.trim().toLowerCase().replace(/command|cmd/g, '⌘').replace(/control/g, 'ctrl')
  const groups = Object.entries(shortcuts).map(([group, rows]) => [
    group, rows
      .map(([name, key]) => [name, key.replaceAll('⌘', modifier).replaceAll('⇧', 'Shift')])
      .filter(([name, key]) => (group + ' ' + name + ' ' + key).toLowerCase().includes(filter)),
  ]).filter(([, rows]) => rows.length)
  return (
    <Modal title="Keyboard shortcuts" width={510} onClose={close}>
      <input type="search" aria-label="Search shortcuts" value={query} autoFocus
        placeholder="Find a command or key" onChange={e => setQuery(e.target.value)} />
      <div className="shortcut-list">
        {groups.map(([group, rows]) => (
          <section key={group}>
            <h3>{group}</h3>
            {rows.map(([name, key]) => (
              <div className="dialog-line" key={key}>{name}<kbd>{key}</kbd></div>
            ))}
          </section>
        ))}
        {!groups.length && <p role="status">No shortcuts found. Try a different command or key.</p>}
      </div>
      <small>Enable Strudel Alt shortcuts in Settings to use Alt in the editor.{apple && ' On Mac, use Option for Alt.'}</small>
    </Modal>
  )
}

const snippets = [
  ['Rhythm', 's("bd ~ [sd bd] hh*2")'],
  ['Multiple layers', 'stack(s("bd*4"), s("~ cp ~ cp"))'],
  ['Notes', 'note("c4 eb4 g4 bb4").s("sine")'],
  ['Chords', 'note("<[c3,eb3,g3] [f3,ab3,c4]>").s("piano")'],
  ['Scale', 'n("0 2 4 6").scale("F3:minor").s("triangle")'],
  ['Filter sweep', '.lpf(sine.range(250, 4500).slow(4))'],
  ['Delay and reverb', '.delay(0.25).room(0.4)'],
  ['Envelope', '.attack(0.04).decay(0.2).sustain(0.5).release(0.6)'],
  ['Every fourth cycle', '.every(4, x => x.fast(2))'],
]
function Reference({ close, insert, patches, setDialog }) {
  const [tab, set] = useState('Patterns')
  return (
    <Modal title="Strudel reference" width={570} onClose={close}>
      <div className="switcher reference-tabs" role="group" aria-label="Reference topics">
        {['Patterns', 'Sounds', 'Projects'].map((t) => (
          <button key={t} aria-pressed={t === tab} className={t === tab ? 'active' : ''} onClick={() => set(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Patterns' ? (
        <>
          <p>
            Choose a snippet to insert it at the cursor. Start a new layer with <code>$:</code>.
            Use spaces between events, <code>~</code> for a rest and <code>*</code> to repeat.
          </p>
          <div className="snippets">
            {snippets.map(([title, s]) => (
              <button
                key={s}
                title={'Insert ' + title.toLowerCase()}
                onClick={() => {
                  close()
                  insert(s)
                }}
              >
                <small>{title}</small>
                <code>{s}</code>
                <Plus size={14} />
              </button>
            ))}
          </div>
          <a href="https://strudel.cc/learn/code/" rel="noopener noreferrer" target="_blank">
            Strudel documentation <SquareArrowOutUpRight size={13} />
          </a>
        </>
      ) : tab === 'Sounds' ? (
        <>
          <p>
            Choose a sound to insert <code>.s()</code> at the cursor.
          </p>
          <button className="secondary" onClick={() => setDialog({ kind:'library', section:'strudel' })}>
            <AudioLines /> Browse Strudel sounds
          </button>
          <div className="sounds-list">
            {[...patches.map((s) => s.slug), ...builtInSounds].map((key) => (
              <button
                key={key}
                onClick={() => {
                  close()
                  insert('.s("' + key + '")')
                }}
              >
                {key}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="help">
          <h3>Live and Arrange</h3>
          <p>Live plays all unmuted patterns together. Arrange plays clips on the timeline.
            Adjust individual tracks in Mixer. Press Update to hear edits during playback.</p>
          <h3>File order</h3>
          <p>Define helpers before you use them. Give each layer a unique name or use <code>$:</code>.
            Comment out unfinished code, even in muted files or files outside the arrangement.</p>
          <h3>Tempo</h3>
          <p>One cycle lasts four beats. The last <code>setcpm</code> or <code>setcps</code> in your files
            overrides the tempo control.</p>
          <h3>Sound Lab</h3>
          <p>Each project has its own sounds. Duplicate a sound before editing to keep the original.
            Use its name in <code>.s()</code> or add a pattern from Sound Lab.</p>
          <p>Choose A–D to shape an oscillator. Open its Wave editor to draw a cycle, change harmonics
            or extract a note from a recording. Try Glasswing in Examples &amp; patterns to hear how
            <code> .wt()</code> moves through a custom table.</p>
          <h3>Saving and sharing</h3>
          <p>Phase saves to this browser. Use Export → Project backup to keep your work and mix settings.
            Import all numbered parts together. Relink missing files in Sample library → Packs.
            Samples loaded from external links can change.</p>
          <a href="https://github.com/davu-dev/phase-studio" target="_blank" rel="noopener noreferrer">
            Phase source code and licenses <SquareArrowOutUpRight size={13} />
          </a>
        </div>
      )}
    </Modal>
  )
}
function audibleLayers(song, range, bpm) {
  const clock = song.tempoMap?.length ? gridFor(song,bpm) : bpm
  const patterns = song.patterns.filter(p => p.kind === 'code' ? p.source.trim() : p.phrase.events.length)
  const destinations = new Set()
  if (song.mode === 'live') {
    for (const p of patterns) destinations.add(p.homeTrackId)
  } else {
    const sources = new Set(patterns.map(p => p.id))
    const assets = new Map(song.assets.map(a => [a.id, a]))
    for (const clip of song.clips) {
      const tick = Math.max(clip.start, range.start)
      if (clip.muted || tick >= Math.min(clip.start + clip.length, range.end)) continue
      if (sources.has(clip.patternId) || (clip.assetId && regionAt(clip, assets.get(clip.assetId), tick, clock)))
        destinations.add(clip.trackId)
    }
  }
  const tracks = mixTracks(song)
  return tracks.filter(t => destinations.has(t.id) && mixLevel(t, tracks) > 0).length
}
function AudioExport({ song, close, bpm, notify, selection, readAsset, sampleHost, sampleStatus }) {
  const [stems,split] = useState(false)
  const [tail,setTail] = useState(0)
  const [omissions, showOmissions] = useState(null)
  const [rate, setRate] = useState(sampleRate)
  const [channels, setChannels] = useState(2)
  const [polyphony, setPolyphony] = useState(128)
  const [startCycle, setStartCycle] = useState(0)
  const [normalize, setNormalize] = useState(true)
  const [format, setFormat] = useState('wav'),
    [cycles, setCycles] = useState(song.loopCycles ?? 8),
    [selected, setSelected] = useState(!!selection),
    [resolved, setResolved] = useState(null),
    [progress, report] = useState(null),
    [error, fail] = useState('')
  const controller = useRef(null)
  const busy = progress !== null
  const live = song.mode === 'live'
  const range = selected ? selection : renderRange(song, +cycles)
  if (live) {
    range.start = Number(startCycle) * ticksPerCycle
    range.end += range.start
  }
  const tempo = resolved?.bpm ?? bpm
  const seconds = live && resolved ? resolved.seconds : gridFor(live ? {} : song,tempo).duration(range.start,range.end)+Number(tail)
  const audible = audibleLayers(song, range, tempo)
  const outputs = stems ? stemList(song) : null
  const width = outputs ? outputs.length * 2 : channels
  const size = seconds * (format === 'wav' ? rate * width * 2 : 24000) / 1e6
  useEffect(() => () => controller.current?.abort(), [])
  function cancel() {
    controller.current?.abort()
    controller.current = null
    close()
  }
  const [mapped, setMapped] = useState(false)
  const needsMapping = conflicts(song).length > 0
  async function start(e) {
    e.preventDefault()
    const c = (controller.current = new AbortController())
    report(0)
    fail('')
    const warnings = new Set()
    try {
      const blob = await renderSong(song, {
        range, format, readAsset, sampleHost, rate, channels, polyphony:Number(polyphony), normalize,
        stems:outputs,tailSeconds:Number(tail),
        onWarning: (e) => warnings.add(e.message),
        onPlan: plan => {
          setResolved(plan)
          // Compile all referenced code first, even if the range has no active tracks.
          if (!audibleLayers(song, range, plan.bpm))
            throw Error('Add a pattern or audio clip and unmute at least one layer in this range.')
        },
        signal: c.signal,
        onProgress: (p) => report(clamp(p, 0, 1)),
      })
      if (c.signal.aborted) return
      download(song.name + (stems?'.stems.zip':'.'+format), blob)
      if (warnings.size) {
        showOmissions([...warnings])
      } else {
        close()
        notify(stems?'Stems exported':format.toUpperCase() + ' exported')
      }
    } catch (e) {
      if (!c.signal.aborted) {
        fail([e.message, ...warnings].join(' '))
        report(null)
      }
    }
  }
  if (omissions) return (
    <Modal title="Exported with warnings" onClose={cancel}>
      <p>{song.name}.{format} was exported with these changes to the mix.</p>
      <ul>{omissions.map(message => <li key={message}><p>{message}</p></li>)}</ul>
      <footer><button className="primary" onClick={cancel}>Done</button></footer>
    </Modal>
  )
  return (
    <Modal title="Export audio" width={490} onClose={cancel}>
      <form className="render-form" onSubmit={start}>
        <p>
          {song.name} · {audible} audible {audible === 1 ? 'layer' : 'layers'}
        </p>
        <div className="switcher" role="group" aria-label="Audio format">
          {['wav', 'mp3'].map((f) => (
            <button
              disabled={busy}
              type="button"
              key={f}
              aria-pressed={format === f}
              aria-label={f.toUpperCase()}
              onClick={() => {
                if (f==='mp3') {split(false);setChannels(2);setRate(r=>Math.min(r,48000))}
                setFormat(f)
              }}
              className={format === f ? 'active' : ''}
            >
              {f.toUpperCase()}<small>{f === 'wav' ? 'Lossless' : 'Smaller file'}</small>
            </button>
          ))}
        </div>
        <small className="render-summary">{channels===2 ? 'Stereo' : channels===1 ? 'Mono' : channels+' channels'} · {rate/1000} kHz · {format === 'wav' ? '16-bit PCM' : '192 kbps'} · {normalize ? 'Peak normalized' : 'Original levels'}</small>
        {format==='wav' && <label className="dialog-line">Separate WAV stems (ZIP)
          <input type="checkbox" checked={stems} disabled={busy} onChange={e=>{
            split(e.target.checked)
            if(e.target.checked){setChannels(2);setNormalize(false)}
          }}/>
        </label>}
        {stems && <small>{outputs.length} aligned stereo files · Grouped tracks print together. Shared sends print once. Master level applies before master effects.</small>}
        <label className="dialog-line">Effect tail (seconds)
          <input type="number" disabled={busy} value={tail} min="0" max="30" step="0.1" required onChange={e=>{setResolved(null);setTail(e.target.value)}}/>
        </label>
        <div className={live ? 'cycle-range' : ''}>
          {live && <label className="dialog-line">Start cycle
            <input type="number" min="0" step="0.25" required disabled={busy} value={startCycle}
              onChange={e=>{setResolved(null);setStartCycle(e.target.value)}}/>
          </label>}
          {live ? <div className="dialog-line">
            <label htmlFor="cycles">Cycles</label>
            <input
              id="cycles"
              required
              type="number"
              disabled={busy}
              value={cycles}
              min="1"
              step="1"
              onChange={(e) => {setResolved(null);setCycles(e.target.value)}}
            />
          </div> : (
            <label className="dialog-line">
              Range
              <select value={selected ? 'selection' : 'all'} disabled={busy}
                onChange={e => setSelected(e.target.value === 'selection')}>
                <option value="all">Full arrangement</option>
                <option value="selection" disabled={!selection}>Selection · once</option>
              </select>
            </label>
          )}
        </div>
        <div className="render-estimate" aria-live="polite">
          <strong>{live && resolved ? '' : 'About '}{seconds.toFixed(2)} s · {size.toFixed(2)} MB</strong>
          <small>
            {+tempo.toFixed(2)} BPM · 10 minutes maximum.
            {live ? !resolved && ' Tempo changes in your code can affect the duration.' :
              song.tempoSource === 'transport' ? ' Take tempo follows the transport.' :
              calculatedTempo(song, resolved?.tempoFileId) ? ' Calculated in code.' : ' Code can override tempo.'}
          </small>
        </div>
        {exportRequirements(song).map(note=><p key={note}>{note}</p>)}
        <details className="render-settings">
          <summary>Output settings</summary>
          {!live && <small>Estimated memory for audio alone · {(seconds * rate * width * 4 / 1e6).toFixed(1)} MB</small>}
          <label className="dialog-line">Sample rate
            <select value={rate} disabled={busy} onChange={e=>setRate(Number(e.target.value))}>
              {[44100,48000,...(format==='wav'?[96000]:[])].map(r=><option key={r} value={r}>{r/1000} kHz</option>)}
            </select>
          </label>
          {format==='wav' && <label className="dialog-line">Channels
            <select value={channels} disabled={busy||stems} onChange={e=>setChannels(Number(e.target.value))}>
              <option value="1">Mono</option><option value="2">Stereo</option>
              {[4,6,8].map(n=><option key={n} value={n}>{n} · {n/2} stereo pairs</option>)}
            </select>
          </label>}
          {channels>2 && <small>Strudel orbit 0 uses channels 1–2, orbit 1 uses 3–4 and further orbits wrap. Local Phase patches use the first pair.</small>}
          <label className="dialog-line">Voices per track
            <input type="number" disabled={busy} required min="1" max="512" value={polyphony} onChange={e=>setPolyphony(e.target.value)}/>
          </label>
          <label className="dialog-line">Normalize peak to −1 dB
            <input type="checkbox" disabled={busy||stems} checked={normalize} onChange={e=>setNormalize(e.target.checked)}/>
          </label>
          {!normalize && <small>Levels above full scale will clip. Lower the track levels if needed.</small>}
        </details>
        {usesPacks(song) && <DependencyReport song={song}/>}
        {(runsPatterns(song) || needsMapping) && <SetWarning song={song}/>}
        {error && <p className="failure" role="alert">{error}</p>}
        {needsMapping && <label className="dialog-line">
          Use local sounds for these names
          <input type="checkbox" required checked={mapped} onChange={e=>setMapped(e.target.checked)}/>
        </label>}
        {busy && sampleStatus && <p role="status">{sampleStatus}</p>}
        {busy && <progress aria-label="Rendering audio" value={progress} max="1" />}
        <footer>
          <button type="button" className="secondary" onClick={cancel}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            <Download />
            {busy ? 'Rendering ' + Math.round(progress * 100) + '%' : stems?'Export stems':'Export ' + format.toUpperCase()}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
// File and IndexedDB reads may finish after dismissal or a newer choice.
function useDialogRead(close) {
  const request = useRef()
  const [error, fail] = useState('')
  function cancel() {
    request.current?.abort()
  }
  useLayoutEffect(() => cancel, [])
  async function read(action) {
    cancel()
    fail('')
    const controller = new AbortController()
    request.current = controller
    try {
      await action(controller.signal)
      if (!controller.signal.aborted) close()
    } catch (e) {
      if (!controller.signal.aborted) fail(e.message)
    }
  }
  function dismiss() {
    cancel()
    close()
  }
  return { read, error, dismiss }
}

function ImportDialog({ close, load, setDialog }) {
  const { read, error, dismiss } = useDialogRead(close)
  const [hover, setHover] = useState(false)
  const [newSet, setNewSet] = useState(false)
  const [progress, setProgress] = useState('')
  const input = useRef()
  function select(files) {
    if (files.length === 1 && /\.midi?$/i.test(files[0].name))
      return setDialog({ kind:'midi', mode:'import', file:files[0] })
    if (files.length) read(async signal => {
      setProgress('')
      try {
        await load([...files], signal, { newSet, onStatus: setProgress })
      } finally {
        if (!signal.aborted) setProgress('')
      }
    })
  }
  return (
    <Modal title="Import" width={480} onClose={dismiss}>
      <input
        hidden
        ref={input}
        type="file"
        multiple
        accept={'.strudel,.js,.mjs,.txt,.orc,.zip,.mid,.midi' + (newSet ? '' : ',.json,' + recordingAccept)}
        onChange={(e) => {
          select(e.target.files)
          e.target.value = ''
        }}
      />
      <button
        className={'dropzone ' + (hover ? 'over' : '')}
        onClick={() => input.current.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setHover(true)
        }}
        onDragLeave={() => setHover(false)}
        onDrop={(e) => {
          e.preventDefault()
          setHover(false)
          select(e.dataTransfer.files)
        }}
      >
        <Upload size={24} />
        <strong>{hover ? 'Drop to import' : 'Choose files or drop them here'}</strong>
        <small>{newSet ? 'Strudel code or a ZIP of patterns' : 'Patterns, MIDI, audio, video, sounds or a project backup'}</small>
      </button>
      {progress && <p role="status">{progress}</p>}
      <label className="dialog-line">
        Open code as a new project
        <input type="checkbox" checked={newSet} onChange={e=>setNewSet(e.target.checked)}/>
      </label>
      <small aria-live="polite">
        {newSet ? 'Your current project stays unchanged. Turn this off to import media, sounds or backups.'
          : 'Code joins this project. Backups always open as separate projects.'}
      </small>
      {error && <p className="failure" role="alert">{error}</p>}
      <details className="import-guide">
        <summary>Supported files and import tips</summary>
        <p className="info-row">
          <FileCode2 /><span><strong>Patterns</strong> Select .strudel, .js, .mjs, .txt or ZIP files.
            Put helpers and Csound .orc files before the patterns that use them.</span>
        </p>
        {!newSet && <>
          <p className="info-row">
            <Music2 /><span><strong>Audio and video</strong> Phase converts media to WAV on this device and adds it to the Sample library. Each WAV can be up to 64 MiB.</span>
          </p>
          <p className="info-row">
            <AudioLines /><span><strong>Sounds</strong> Import .patch.json files into Sound Lab.</span>
          </p>
          <p className="info-row">
            <FolderOpen /><span><strong>Project backups</strong> Select a .phase.zip or .phase.json file.
              For multipart backups, select all numbered parts together.</span>
          </p>
        </>}
      </details>
      <small>Playback and audio export run JavaScript. Only run code you trust.</small>
    </Modal>
  )
}
async function exportBackup(song, readAsset, fail) {
  try {
    if (song.assets.length) download(song.name + '.phase.zip', await packSong(song, readAsset))
    else download(song.name + '.phase.json', JSON.stringify(exportProject(song)))
  } catch (error) {
    fail(error.message)
  }
}

function BackupWarning({ song }) {
  try {
    checkBackupLimits(song)
    return null
  } catch (e) {
    return <p className="failure">{e.message} This backup cannot be imported whole.
      {song.assets.length ? ' Use recovery files to keep your work.' : ' Export it to keep your work.'}</p>
  }
}

function Versions({ song, store, restore, close }) {
  const { read, error, dismiss } = useDialogRead(close)
  const [versions, setVersions] = useState()
  const [historyError, fail] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    store.history(song.id).then(setVersions, e => fail(e.message))
  }, [store, song.id])
  function select(revision) {
    setBusy(true)
    read(async signal => {
      try {
        const copy = await store.restore(song.id, revision, signal)
        if (!signal.aborted) restore(copy)
      } finally {
        if (!signal.aborted) setBusy(false)
      }
    })
  }
  return (
    <Modal title="Previous versions" onClose={dismiss}>
      <p>Restore a saved version of “{song.name}” as a separate project.</p>
      {(historyError || error) && <p className="failure">{historyError || error}</p>}
      {!versions && !historyError && <p>Loading…</p>}
      {versions?.map(({ revision, name, savedAt, bpm }) => (
        <button key={revision} className="version-row" disabled={busy}
          aria-label={'Restore revision ' + revision + ' as copy'} onClick={() => select(revision)}>
          <strong>Revision {revision} · {name} · {bpm} BPM</strong>
          <small>{new Date(savedAt).toLocaleString()} · Restore as copy</small>
        </button>
      ))}
      {versions?.length === 0 && <p>No versions saved yet.</p>}
    </Modal>
  )
}

function RecoveryFiles({ song, readAsset }) {
  const request = useRef()
  const [result, setResult] = useState()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  useLayoutEffect(() => () => request.current?.abort(), [])
  async function prepare() {
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    fail('')
    try {
      const files = await recoverSong(song, readAsset, controller.signal)
      if (!controller.signal.aborted) setResult(files)
    } catch (error) {
      if (!controller.signal.aborted) fail(error.message)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <>
    <p>Recovery files include your current source and available, permitted originals. Extract them manually.
      Phase cannot open this ZIP as a project.</p>
    {error && <p role="alert" className="failure">{error}</p>}
    {result ? <>
      {result.omissions.map(message => <p className="failure" key={message}>{message}</p>)}
      <button className="secondary" onClick={() => download(song.name + '.recovery.zip', result.blob)}>
        <Download />Download recovery ZIP
      </button>
    </> : <button className="secondary" disabled={busy} onClick={prepare}>
      {busy ? 'Checking recordings…' : 'Prepare recovery files'}
    </button>}
  </>
}

function Recovery({ song, conflictSong, pendingSongs, store, recovery, retry, resolveConflict, close, readAsset }) {
  const [error, fail] = useState('')
  const targets = pendingSongs.length ? pendingSongs : store && !conflictSong ? [] : [conflictSong || song]
  return (
    <Modal title="Unsaved changes" onClose={close}>
      {!store && <p>Phase couldn’t open browser storage. This temporary session uses an older local copy or the starter. Export edits before reloading.</p>}
      <p className="failure">{recovery.message}</p>
      {error && <p role="alert" className="failure">{error}</p>}
      {conflictSong && <p>Save “{conflictSong.name}” separately to keep both versions. Reload after saving to see the original.</p>}
      {targets.map(target => (
        <div key={target.id}>
          <div className="dialog-line recovery-song">
            <strong>{target.name}</strong>
            {!usesPacks(target) && <button className="secondary" onClick={() => exportBackup(target, readAsset, fail)}>Export backup</button>}
          </div>
          {usesPacks(target) && <BundleDownloads song={target} readAsset={readAsset}/>}
          <BackupWarning song={target} />
          {(!!target.assets.length || usesPacks(target)) && <RecoveryFiles song={target} readAsset={readAsset} />}
        </div>
      ))}
      <footer>
        {recovery.conflict ? (
          <button className="primary" onClick={() => { resolveConflict(); close() }}>
            {conflictSong ? 'Save as copy' : 'Cancel deletion'}
          </button>
        ) : store && <button className="primary" onClick={() => { retry(); close() }}>Retry save</button>}
      </footer>
    </Modal>
  )
}

function PerformanceReview({ dialog, close, createTake, discardTake }) {
  const { take } = dialog
  const versions = take.changes.filter(c => c.song).length
  const available = take.played.events.length > 0
  const fixed = take.played.tempoHistory[0]?.cps * 240
  const linkable = versions===1 && fixed>=30 && fixed<=320 && !take.played.requiresCapture &&
    take.played.tempoHistory.length===1 && take.played.inputs.length===1
  const [error, fail] = useState('')
  return (
    <Modal title="Review take" width={510} onClose={close}>
      <strong>{take.played.seconds.toFixed(2)} s · {versions} played {versions===1?'version':'versions'}</strong>
      <p>Build an arrangement from what you played. Captured clips keep the timing, mix changes and notes you heard, even if you edit the original code.</p>
      <p>Replay uses your starting sounds and skips external callbacks. Pin samples before capture to keep the same versions.</p>
      {take.played.events.some(e=>e.csound) && <p>In Arrange, select the clip and choose Edit Csound notes to change its pitch, timing or instrument.
        {take.played.orchestra && ' This take includes custom orchestra code. You’ll review it again before playback or export.'}</p>}
      {!available && <p className="failure">No notes or hits were captured. Unmute a track and play a longer section.</p>}
      <small>Review take reopens this recording until you reload the tab.</small>
      {linkable && <button className="secondary" title="Rerun the original code. Random values may change."
        onClick={()=>{try { createTake({...take,played:undefined,bpm:fixed}) } catch (e) { fail(e.message) }}}>
        Link original patterns
      </button>}
      {error && <p className="failure" role="alert">{error}</p>}
      <footer className="score-actions">
        <button className="secondary" onClick={discardTake}>Discard</button>
        <button disabled={!available} className="primary" onClick={() => {
          try { createTake(take) } catch (e) { fail(e.message) }
        }}>Create captured phrase</button>
      </footer>
    </Modal>
  )
}

function exportFiles(project) {
  download(project.name + ' - Code.zip',
    zipSync(Object.fromEntries(project.files.map(f => [f.name, strToU8(f.code)]))), 'application/zip')
}

function Composition({ song, project, selection, close, readAsset, setDialog }) {
  const [trace] = useState(() => getPerformanceTrace(song.id))
  const passes = [...new Set(trace?.events.map(e => e.pass))].reverse()
  const [pass, setPass] = useState(passes[0])
  const [played, convert] = useState(false)
  const [scope, select] = useState(selection ? 'selection' : 'all')
  const [cycles, setCycles] = useState(song.loopCycles ?? 8)
  const [report, setReport] = useState(null)
  const [error, fail] = useState('')
  const live = song.mode === 'live'
  const available = !!trace?.events.length
  const range = played ? {
    pass, start: pass ? trace.loop.start : trace.from, end: pass === trace.pass ? trace.end : trace.loop.end,
  } : scope === 'selection' ? selection : scope === 'loop' ? song.loop : renderRange(song, +cycles)
  useLayoutEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setReport(null)
    fail('')
    compositionReport(played ? { trace, range, song } : { song, range }, signal)
      .then(data => { if (!signal.aborted) setReport(data) }, e => { if (!signal.aborted) fail(e.message) })
    return () => controller.abort()
  }, [played, trace, song, range.start, range.end, pass])
  return (
    <Modal title="Export composition code" width={570} onClose={close}>
      <p>{song.name} · {played ? 'Played events' : live ? 'Live' : 'Arrange'} · Ticks {range.start}–{range.end}</p>
      {!played && (live ?
        <label className="dialog-line">Cycles<input type="number" min="1" step="1" value={cycles}
          onChange={e => setCycles(e.target.value)} /></label> :
        <label className="dialog-line">Range<select value={scope} onChange={e => select(e.target.value)}>
          <option value="all">Full arrangement</option>
          <option value="selection" disabled={!selection}>Selection · once</option>
          <option value="loop" disabled={!song.loop}>Loop · once</option>
        </select></label>)}
      {played && passes.length > 1 && <label className="dialog-line">Played pass
        <select value={pass} onChange={e => setPass(+e.target.value)}>
          {passes.map(p => <option key={p} value={p}>Pass {p + 1}</option>)}
        </select></label>}
      {exportRequirements(song,true).map(note=><p key={note}>{note}</p>)}
      <p>Export this range as a repeating Strudel pattern. Random choices stay fixed. Use a project backup to keep your mix, effects, automation and sounds.</p>
      {!report && !error && <p role="status">Checking timing and notes…</p>}
      {error && <p className="failure" role="alert">{error}</p>}
      {report && <>
        <strong>{report.count ? report.count + ' verified events · ' + +report.bpm.toFixed(3) + ' BPM' : 'No portable events in this range'}</strong>
        {report.computed && <p>Computed code was skipped.
          {song.tempoSource !== 'transport' && ' It may override the tempo during playback.'}</p>}
        {!played && song.tempoSource === 'transport' && <p>Take tempo follows the transport.</p>}
        {!!report.dependencies.length && <p>Requires matching sounds · {report.dependencies.join(', ')}</p>}
        {!!report.omissions.length && <div className="score-omissions">
          <strong>Omitted · {report.omissions.length}</strong>
          {report.omissions.map((item, i) => <div key={i}>
            {song.patterns.find(p => p.id === item.fileId)?.name ?? 'Source'}
            {item.clipId && ' · Clip ' + (song.clips.findIndex(c => c.id === item.clipId) + 1)} — {item.reason}
          </div>)}
        </div>}
      </>}
      {usesPacks(song) && <>
        <DependencyReport song={song} range={range}/>
        <small>Setup code links to remote files that can change. Use a project backup for verified originals.</small>
        <button className="secondary" onClick={()=>download(song.name+'.samples.json',JSON.stringify({
          version:1,...sampleDependencies(song,range),sampleLocks:song.sampleLocks,samplePacks:song.samplePacks,omissions:report?.omissions,
        },null,2))}>Sample manifest</button>
      </>}
      {available ? <>
        <p>Last playback · revision {trace.revision} ·
          Convert the notes and hits you heard without running the code again. Timing rounds to the nearest tick.</p>
        {trace.converted && <p>Played seconds are mapped to {trace.bpm} BPM. Use Capture performance to keep the tempo history.</p>}
        {trace.truncated && <p className="failure">Only the last 8,192 onsets remain.</p>}
        <button className="secondary" disabled={!report && !error} onClick={() => convert(!played)}>
          {played ? 'Use current score' : 'Convert played events'}
        </button>
      </> : <p>For generative patterns, play the project first to export what you hear.</p>}
      <footer className="score-actions">
        <button className="secondary" disabled={!project.files.length} onClick={() => exportFiles(project)}>All code</button>
        <button className="secondary" onClick={() => usesPacks(song) ? setDialog({kind:'bundle',song}) : exportBackup(song, readAsset, fail)}>Project backup</button>
        <button disabled={!report?.code} className="primary"
          onClick={() => download(song.name.slice(0, 48) + ' - Composition.strudel', report.code, 'text/plain')}>
          <Download />Download composition
        </button>
      </footer>
    </Modal>
  )
}

export function ExportMenu({ playing, print, togglePrint, project, song, active, sound, setDialog, readAsset, notify, resample }) {
  return (
    <>
      <button onClick={() => setDialog({ kind: 'audio' })}>
        <Music2 /> Export audio <small>WAV / MP3</small>
      </button>
      <button onClick={() => setDialog({ kind: 'midi', mode: 'export' })}><Music2 /> Export MIDI <small>.mid</small></button>
      <button onClick={resample}><AudioLines /> Resample to Sound Lab</button>
      <button disabled={!playing || (print && !print.finish)} onClick={togglePrint}
        title="Record stereo audio before monitor volume for up to three minutes. Stop saves the WAV.">
        <AudioLines/> {print ? 'Save live WAV' : 'Record live mix'} <small>{playing ? 'WAV · 3 min' : 'Play first'}</small>
      </button>
      <hr />
      <button onClick={() => setDialog({ kind: 'composition' })}>
        <FileCode2 /> Export composition code
      </button>
      {active && (
        <button onClick={() => download(active.name, active.code, 'text/plain')}>
          <FileCode2 /> Current file <small>.{active.name.split('.').pop()}</small>
        </button>
      )}
      <button disabled={!project.files.length} onClick={() => exportFiles(project)}>
        <FolderArchive /> All code <small>.zip</small>
      </button>
      {sound && !sound.assetId && (
        <button onClick={() => download(sound.slug + '.patch.json', JSON.stringify(sound, null, 2))}>
          <AudioLines /> Current sound <small>.patch.json</small>
        </button>
      )}
      <hr />
      <button onClick={() => usesPacks(song) ? setDialog({kind:'bundle',song}) : exportBackup(song, readAsset, message => song.assets.length
        ? setDialog({ kind: 'recovery-files', attempt: uid(), message, song }) : notify(message))}>
        <FolderOpen /> Project backup <small>{song.assets.length || usesPacks(song) ? '.phase.zip' : '.phase.json'}</small>
      </button>
      <BackupWarning song={song} />
    </>
  )
}
export default function Dialogs(props) {
  const { dialog: d, close, prefs, setPrefs } = props
  if (!d) return null
  if (d.kind === 'unsupported') return (
    <Modal title="Cannot make a visual copy" onClose={close}>
      <p className="failure">{d.reason}</p>
      <p>Use literal notes or drums with rests, stacks, sound, gain and duration. For generative code,
        play it first and use Capture selection. Your original text stays intact.</p>
      <footer><button className="secondary" onClick={close}>Cancel</button></footer>
    </Modal>
  )
  if (d.kind === 'versions') return <Versions {...props} />
  if (d.kind === 'recovery') return <Recovery {...props} />
  if (d.kind === 'bundle') return (
    <Modal title="Project backup" onClose={close}>
      <p>{d.song.name} · .phase.zip</p>
      <BundleDownloads song={d.song} readAsset={props.readAsset}/>
      <details><summary>Recovery files</summary><RecoveryFiles song={d.song} readAsset={props.readAsset}/></details>
      <footer><button className="secondary" onClick={()=>props.setDialog({kind:'audio'})}>Export audio</button></footer>
    </Modal>
  )
  if (d.kind === 'recovery-files') return (
    <Modal title="Project backup unavailable" onClose={close}>
      <p className="failure">{d.message}</p>
      <RecoveryFiles key={d.attempt} song={d.song} readAsset={props.readAsset} />
    </Modal>
  )
  if (d.kind === 'library') return <Library {...props} />
  if (d.kind === 'import') return <ImportDialog {...props} />
  if (d.kind === 'performance') return <PerformanceReview {...props} />
  if (d.kind === 'composition') return <Composition {...props} />
  if (d.kind === 'audio') return <AudioExport {...props} />
  if (d.kind === 'reference') return <Reference {...props} />
  if (d.kind === 'shortcuts') return <Shortcuts close={close} />
  if (d.kind === 'settings')
    return (
      <Modal title="Studio settings" width={470} onClose={close}>
        <section className="studio-preferences">
          <h3>Code editor</h3>
          <label className="dialog-line">
            Editor preset
            <select aria-label="Editor preset" value={prefs.preset}
              onChange={e=>setPrefs({...prefs,...editorPresets[e.target.value],preset:e.target.value})}>
              <option value="custom">Custom</option>
              <option value="studio">Studio</option>
              <option value="compact">Compact</option>
              <option value="performance">Performance</option>
            </select>
          </label>
          <label className="dialog-line">
            Indentation
            <select value={prefs.spaces} onChange={e=>setPrefs({...prefs,preset:'custom',spaces:+e.target.value})}>
              <option value="2">2 spaces</option>
              <option value="4">4 spaces</option>
            </select>
          </label>
          <div className="dialog-line">
            Editor font size{' '}
            <select
              title="Font size"
              aria-label="Font size"
              value={prefs.font}
              onChange={(e) => setPrefs({ ...prefs, preset:'custom', font: +e.target.value })}
            >
              {[10, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40].map((n) => (
                <option key={n} value={n}>
                  {n} px
                </option>
              ))}
            </select>
          </div>
          <h3>Display and shortcuts</h3>
          {['wrap', 'minimap', 'lineNumbers', 'activeLine', 'strudelKeys'].map((key, i) => (
            <label className="dialog-line" key={key}>
              {['Wrap long lines', 'Show minimap', 'Line numbers and folding', 'Highlight active line', 'Strudel Alt shortcuts'][i]}
              <input
                type="checkbox"
                checked={prefs[key]}
                onChange={() => setPrefs({ ...prefs, preset:key === 'strudelKeys' ? prefs.preset : 'custom', [key]: !prefs[key] })}
              />
            </label>
          ))}
          <ReplSettings prefs={prefs} setPrefs={setPrefs} />
          <h3>Storage</h3>
          <p>Phase saves changes in this browser. Choose Export → Project backup to move your work to another device.</p>
          <OfflineStatus />
          <small>Phase 1.0 · Built with Strudel · AGPL-3.0-or-later</small>
        </section>
      </Modal>
    )
  return <NameDialog dialog={d} close={close} />
}
