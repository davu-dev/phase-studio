import { OfflineStatus } from './platform/OfflineStatus.jsx'
import { recordingAccept } from './platform/recordingImport'
import { liveRequirements } from './strudel/workspace.js'
import { conflicts } from './strudel/profile.js'
import { RuntimePicker, SetWarning } from './strudel/RuntimePicker'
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
import { checkBackupLimits } from './studio/song'
import { packSong, recoverSong } from './studio/bundle'
import Library from './sampler/Library'
import { renderSong, compositionReport, getPerformanceTrace } from './engine'
import { renderRange, sampleRate } from './studio/transport'
import { secondsAt, ticksPerCycle } from './studio/time'
import { strToU8, zipSync } from 'fflate'
import { builtInSounds } from './synth'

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
const shortcuts = [
  ['Play / update all layers', '⌘ Enter'],
  ['Stop playback', '⌘ .'],
  ['Strudel · play or update', 'Alt Enter'],
  ['Strudel · stop', 'Alt .'],
  ['Strudel · previous or next $', 'Alt Q / Alt W'],
  ['Save locally', '⌘ S'],
  ['New pattern file', '⌘ ⇧ N'],
  ['Find / replace', '⌘ F'],
  ['Toggle line comment', '⌘ /'],
  ['Show completions', 'Ctrl Space'],
  ['Undo / redo', '⌘ Z / ⌘ ⇧ Z'],
  ['Toggle explorer', '⌘ B'],
  ['Sound Lab keyboard', 'A – K, W E T Y U'],
  ['Move notes or focus a drum step', 'Arrow keys'],
  ['Resize notes', 'Shift + ← / →'],
  ['Select notes in bar', '⌘ A'],
  ['Remove notes or drum hit', 'Delete'],
]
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
function Reference({ close, insert, patches }) {
  const [tab, set] = useState('Patterns')
  return (
    <Modal title="Strudel reference" width={540} onClose={close}>
      <div className="switcher">
        {['Patterns', 'Sounds', 'Projects'].map((t) => (
          <button key={t} className={t === tab ? 'active' : ''} onClick={() => set(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Patterns' ? (
        <>
          <p>
            Click to insert at the cursor. Start separate patterns with <code>$:</code>. A space sequences
            events, <code>~</code> rests, and <code>*</code> repeats.
          </p>
          <div className="snippets">
            {snippets.map(([title, s]) => (
              <button
                key={s}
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
            Click a sound to insert its <code>.s()</code> selector. Open Samples → Packs for Strudel defaults
            or your own libraries. Play and pin the variants you want in Drums and Piano Roll.
          </p>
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
          <h3>Playing a project</h3>
          <p>
            Play evaluates all pattern files as separate layers in order. Closing a tab only hides it. Use the
            Mixer to mute, solo or balance files. Even muted code runs, so fix syntax errors or comment out a
            sketch before playing.
          </p>
          <p>
            One cycle is four beats. The last <code>setcpm</code> or <code>setcps</code> in the files
            overrides the tempo control. Update applies your code and sound edits to playback.
          </p>
          <h3>Using Sound Lab</h3>
          <p>
            Edit a sound directly or duplicate it first. Each project stores its own patches. Insert a new
            pattern with a sound or use its unique name inside <code>.s()</code>.
          </p>
          <h3>Saving and sharing</h3>
          <p>
            Phase autosaves in this browser at this address. Export a project backup to keep a portable copy
            including permitted originals and mix settings. Select all numbered parts together to restore.
            Incomplete backups list external files. Relink them by checksum in Samples → Packs.
            Exported code may load sample URLs whose contents can change.
          </p>
          <a href="https://github.com/davu-dev/phase-studio" target="_blank" rel="noopener noreferrer">
            Phase source code and licenses <SquareArrowOutUpRight size={13} />
          </a>
        </div>
      )}
    </Modal>
  )
}
function audibleLayers(song, range, bpm) {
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
      if (sources.has(clip.patternId) || (clip.assetId && regionAt(clip, assets.get(clip.assetId), tick, bpm)))
        destinations.add(clip.trackId)
    }
  }
  const tracks = mixTracks(song)
  return tracks.filter(t => destinations.has(t.id) && mixLevel(t, tracks) > 0).length
}
function AudioExport({ song, close, bpm, notify, selection, readAsset, sampleHost, sampleStatus }) {
  const [omissions, showOmissions] = useState(null)
  const [rate, setRate] = useState(sampleRate)
  const [channels, setChannels] = useState(2)
  const [polyphony, setPolyphony] = useState(128)
  const [startCycle, setStartCycle] = useState(0)
  const [normalize, setNormalize] = useState(true)
  const strudel = song.profile === 'strudel'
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
  if (live && strudel) {
    range.start = Number(startCycle) * ticksPerCycle
    range.end += range.start
  }
  const tempo = resolved?.bpm ?? bpm
  const seconds = live && song.profile === 'strudel' && resolved ? resolved.seconds : secondsAt(range.end - range.start, tempo)
  const audible = audibleLayers(song, range, tempo)
  const size = seconds * (format === 'wav' ? rate * channels * 2 : 24000) / 1e6
  useEffect(() => () => controller.current?.abort(), [])
  function cancel() {
    controller.current?.abort()
    controller.current = null
    close()
  }
  const [mapped, setMapped] = useState(false)
  const needsMapping = song.profile === 'strudel' && conflicts(song).length>0
  async function start(e) {
    e.preventDefault()
    const c = (controller.current = new AbortController())
    report(0)
    fail('')
    const warnings = new Set()
    try {
      const blob = await renderSong(song, {
        range, format, readAsset, sampleHost, rate, channels, polyphony:Number(polyphony), normalize,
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
      download(song.name + '.' + format, blob)
      if (warnings.size) {
        showOmissions([...warnings])
      } else {
        close()
        notify(format.toUpperCase() + ' exported')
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
    <Modal title="Export audio" onClose={cancel}>
      <form onSubmit={start}>
        <p>
          {song.name} · {audible} audible {audible === 1 ? 'layer' : 'layers'}
        </p>
        <div className="switcher">
          {['wav', 'mp3'].map((f) => (
            <button
              disabled={busy}
              type="button"
              key={f}
              onClick={() => {
                if (f==='mp3') {setChannels(2);setRate(r=>Math.min(r,48000))}
                setFormat(f)
              }}
              className={format === f ? 'active' : ''}
            >
              {f.toUpperCase()}
            </button>
          ))}
        </div>
        <p>{channels===2 ? 'Stereo' : channels===1 ? 'Mono' : channels+' channels'} · {rate/1000} kHz · {format === 'wav' ? '16-bit PCM' : '192 kbps'} · {normalize ? 'Peak normalized' : 'Original levels'}</p>
        {live && strudel && <label className="dialog-line">Start cycle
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
        {live && song.profile === 'strudel' ? <small>
          {resolved ? seconds.toFixed(2)+' s · '+size.toFixed(2)+' MB' : 'Duration follows the tempo changes in your code and is calculated during export.'} Up to 10 minutes.
        </small> : <small>
          About {seconds.toFixed(2)} s · {size.toFixed(2)} MB at {+tempo.toFixed(2)} BPM.
          {song.tempoSource === 'transport' ? ' Take tempo follows the transport.' :
            calculatedTempo(song, resolved?.tempoFileId) ? ' Calculated in code.' : ' Code can override tempo.'}
          {' '}Up to 10 minutes. Audio buffer alone uses {(seconds * rate * channels * 4 / 1e6).toFixed(1)} MB.
        </small>}
        {liveRequirements(song).map(note=><p key={note}>{note}</p>)}
        <details className="render-settings">
          <summary>Output settings</summary>
          <label className="dialog-line">Sample rate
            <select value={rate} disabled={busy} onChange={e=>setRate(Number(e.target.value))}>
              {[44100,48000,...(format==='wav'?[96000]:[])].map(r=><option key={r} value={r}>{r/1000} kHz</option>)}
            </select>
          </label>
          {format==='wav' && <label className="dialog-line">Channels
            <select value={channels} disabled={busy} onChange={e=>setChannels(Number(e.target.value))}>
              <option value="1">Mono</option><option value="2">Stereo</option>
              {strudel && [4,6,8].map(n=><option key={n} value={n}>{n} · {n/2} stereo pairs</option>)}
            </select>
          </label>}
          {channels>2 && <small>Strudel orbit 0 uses channels 1–2, orbit 1 uses 3–4 and further orbits wrap. Local Phase patches use the first pair.</small>}
          {strudel && <label className="dialog-line">Voices per track
            <input type="number" disabled={busy} required min="1" max="512" value={polyphony} onChange={e=>setPolyphony(e.target.value)}/>
          </label>}
          <label className="dialog-line">Normalize peak to −1 dB
            <input type="checkbox" disabled={busy} checked={normalize} onChange={e=>setNormalize(e.target.checked)}/>
          </label>
          {!normalize && <small>Levels above full scale will clip. Lower the track levels if needed.</small>}
        </details>
        {usesPacks(song) && <DependencyReport song={song}/>}
        {song.profile === 'strudel' ? <SetWarning song={song}/> : !!song.patterns.length && <p>Runs {live ? 'all project' : 'placed pattern'} code with current mix levels. Only export code you trust.</p>}
        {error && <p className="failure">{error}</p>}
        {needsMapping && <label className="dialog-line">
          Use local sounds for these names
          <input type="checkbox" required checked={mapped} onChange={e=>setMapped(e.target.checked)}/>
        </label>}
        {busy && sampleStatus && <p role="status">{sampleStatus}</p>}
        {busy && <progress value={progress} max="1" />}
        <footer>
          <button type="button" className="secondary" onClick={cancel}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            <Download />
            {busy ? 'Rendering ' + Math.round(progress * 100) + '%' : 'Export ' + format.toUpperCase()}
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

function ImportDialog({ close, load }) {
  const { read, error, dismiss } = useDialogRead(close)
  const [hover, setHover] = useState(false)
  const [newSet, setNewSet] = useState(false)
  const [progress, setProgress] = useState('')
  const input = useRef()
  function select(files) {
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
    <Modal title="Import" onClose={dismiss}>
      <input
        hidden
        ref={input}
        type="file"
        multiple
        accept={'.strudel,.js,.mjs,.txt,.orc,.json,.zip,' + recordingAccept}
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
        <Upload size={24} /> Drop files or click to browse
      </button>
      {progress && <p role="status">{progress}</p>}
      <label className="dialog-line">
        Open code as a new Strudel set
        <input type="checkbox" checked={newSet} onChange={e=>setNewSet(e.target.checked)}/>
      </label>
      <p className="info-row">
        <FileCode2 /> {newSet ? 'Files share definitions in order. Import helpers first.' : 'Add code files or a ZIP of patterns to this project.'}
      </p>
      <p className="info-row">
        <FileCode2 /> Import a local .orc file before its Strudel patterns to review the Csound instruments.
      </p>
      <p className="info-row">
        <AudioLines /> Load a Phase sound from a .patch.json file.
      </p>
      {!newSet && <p className="info-row">
        <Music2 /> Add audio or video to Samples. Phase converts supported files to WAV locally, up to 64 MiB per WAV.
      </p>}
      <p className="info-row">
        <FolderOpen /> Open a .phase.zip or .phase.json backup as a new project. Select all numbered parts together.
      </p>
      <small>Strudel code runs JavaScript on playback and audio export. Only run code you trust.</small>
      {error && <p className="failure">{error}</p>}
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

function PerformanceReview({ dialog, close, createTake, discardTake, ...props }) {
  const { take } = dialog
  const versions = take.changes.filter(c => c.song).length
  const available = (take.played ?? take.trace).events.length > 0
  const fixed = take.played?.tempoHistory[0]?.cps * 240
  const linkable = versions===1 && fixed>=30 && fixed<=320 && !take.played.requiresCapture &&
    take.played.tempoHistory.length===1 && take.played.inputs.length===1
  const [converting, setConverting] = useState(false)
  const [error, fail] = useState('')
  if (converting) return <Composition {...props} dialog={{ trace: take.trace }} close={() => setConverting(false)} />
  return (
    <Modal title="Review performance" width={510} onClose={close}>
      {take.played ? <>
        <strong>{take.played.seconds.toFixed(2)} s · {versions} played {versions===1?'version':'versions'}</strong>
        <p>Create a separate arrangement from the played events. It keeps performed timing, mix changes and resolved values. The original scripts stay available. Editing code won’t change these clips.</p>
        <p>Replay uses Phase sounds and the initial patches. Pin samples before capture. External callbacks are excluded.</p>
      </> : <>
      <strong>{((take.end - take.start) / 3840).toFixed(2)} bars · {+take.bpm.toFixed(2)} BPM ·
        {' '}{versions} played {versions === 1 ? 'version' : 'versions'}</strong>
      <p>Create a separate take project with editable clips. Mutes and solos snap to sixteenths.
        The original song and arrangement stay in place. Undo once in the take to clear the capture.</p>
      <p>Fader moves and applied numeric Sound Lab knobs are saved as points for future automation.
        Playback uses the captured tempo, static levels and initial patches. Procedural patterns may play differently.</p></>}
      {!available && <p className="failure">No played onsets. Unmute a track and play a longer section.</p>}
      <small>This review stays in this tab until reload. Choose Review take to reopen it.</small>
      {linkable && <button className="secondary" title="Rerun the original code. Random values may change."
        onClick={()=>{try { createTake({...take,played:undefined,bpm:fixed}) } catch (e) { fail(e.message) }}}>
        Link original patterns
      </button>}
      {!take.played && available && <button className="secondary" onClick={() => setConverting(true)}>
        Convert played events
      </button>}
      {error && <p className="failure" role="alert">{error}</p>}
      <footer className="score-actions">
        <button className="secondary" onClick={discardTake}>Discard</button>
        <button disabled={!available} className="primary" onClick={() => {
          try { createTake(take) } catch (e) { fail(e.message) }
        }}>{take.played ? 'Create captured phrase' : 'Create take project'}</button>
      </footer>
    </Modal>
  )
}

function exportFiles(project) {
  download(project.name + ' - Code.zip',
    zipSync(Object.fromEntries(project.files.map(f => [f.name, strToU8(f.code)]))), 'application/zip')
}

function Composition({ song, project, selection, close, dialog, readAsset, setDialog }) {
  const [trace] = useState(() => dialog.trace ?? getPerformanceTrace(song.id))
  const passes = [...new Set(trace?.events.map(e => e.pass))].reverse()
  const [pass, setPass] = useState(passes[0])
  const [played, convert] = useState(!!dialog.trace)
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
      {liveRequirements(song).map(note=><p key={note}>{note}</p>)}
      <p>One traversal repeats as Strudel. Chance outcomes are fixed. Track levels, effects, automation and
        patch settings stay in the project.</p>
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
        <p>{dialog.trace ? 'Whole Live take' : 'Last playback · revision ' + trace.revision} ·
          Convert audible onsets only, rounded to ticks. This freezes procedural music without rerunning it.</p>
        {trace.converted && <p>Played seconds are mapped to {trace.bpm} BPM. Use Capture performance to keep the tempo history.</p>}
        {trace.truncated && <p className="failure">Only the last 8,192 onsets remain.</p>}
        {!dialog.trace && <button className="secondary" disabled={!report && !error} onClick={() => convert(!played)}>
          {played ? 'Use current score' : 'Convert played events'}
        </button>}
      </> : <p>Play a procedural part first to convert the events you heard.</p>}
      <footer className="score-actions">
        <button className="secondary" disabled={!project.files.length} onClick={() => exportFiles(project)}>Original files</button>
        <button className="secondary" onClick={() => usesPacks(song) ? setDialog({kind:'bundle',song}) : exportBackup(song, readAsset, fail)}>Project backup</button>
        <button disabled={!report?.code} className="primary"
          onClick={() => download(song.name.slice(0, 48) + ' - Composition.strudel', report.code, 'text/plain')}>
          <Download />Download composition
        </button>
      </footer>
    </Modal>
  )
}

export function ExportMenu({ playing, print, togglePrint, project, song, active, sound, setDialog, readAsset, notify }) {
  return (
    <>
      <button onClick={() => setDialog({ kind: 'audio' })}>
        <Music2 /> Export audio <small>WAV / MP3</small>
      </button>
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
  if (d.kind === 'profile') return <RuntimePicker song={props.song} change={d.change} close={close}/>
  if (d.kind === 'import') return <ImportDialog {...props} />
  if (d.kind === 'performance') return <PerformanceReview {...props} />
  if (d.kind === 'composition') return <Composition {...props} />
  if (d.kind === 'audio') return <AudioExport {...props} />
  if (d.kind === 'reference') return <Reference {...props} />
  if (d.kind === 'shortcuts')
    return (
      <Modal title="Keyboard shortcuts" onClose={close}>
        {shortcuts.map(([key, value]) => (
          <div className="dialog-line" key={key}>
            {key}
            <kbd>{value}</kbd>
          </div>
        ))}
        <p>Use Ctrl in place of ⌘ on Windows or Linux.</p>
      </Modal>
    )
  if (d.kind === 'settings')
    return (
      <Modal title="Studio settings" onClose={close}>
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
            {[12, 13, 14, 15, 16, 17, 18, 20, 22].map((n) => (
              <option key={n} value={n}>
                {n} px
              </option>
            ))}
          </select>
        </div>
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
        <p>
          Projects and sounds autosave in this browser. To move a project here, choose Export → Project backup in your other copy of Phase, then import the .phase.zip or .phase.json file here.
        </p>
        <OfflineStatus />
        <small>Phase 1.0 · Built with Strudel · AGPL-3.0-or-later</small>
      </Modal>
    )
  return <NameDialog dialog={d} close={close} />
}
