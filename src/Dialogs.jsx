import React, { useState, useEffect, useRef } from 'react'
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
import { download, exportProject, mixFiles, clamp } from './project'
import { renderAudio } from './engine'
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
const shortcuts = [
  ['Play / update all layers', '⌘ Enter'],
  ['Stop playback', '⌘ .'],
  ['Save locally', '⌘ S'],
  ['New pattern file', '⌘ ⇧ N'],
  ['Find / replace', '⌘ F'],
  ['Toggle line comment', '⌘ /'],
  ['Show completions', 'Ctrl Space'],
  ['Undo / redo', '⌘ Z / ⌘ ⇧ Z'],
  ['Toggle explorer', '⌘ B'],
  ['Sound Lab keyboard', 'A – K, W E T Y U'],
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
            Click a sound to insert its <code>.s()</code> selector. The studio synthesizes these sounds
            locally. External sample libraries and MIDI routing are unavailable.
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
            including sounds and mix settings. Code files alone require matching sounds on the receiving end.
          </p>
          <a href="https://github.com/davu-dev/phase-studio" target="_blank" rel="noopener noreferrer">
            Phase source code and licenses <SquareArrowOutUpRight size={13} />
          </a>
        </div>
      )}
    </Modal>
  )
}
function AudioExport({ project, close, bpm, notify }) {
  const [format, setFormat] = useState('wav'),
    [cycles, setCycles] = useState(project.loopCycles ?? 8),
    [progress, report] = useState(null),
    [error, fail] = useState('')
  const controller = useRef(null)
  const busy = progress !== null
  const seconds = ((+cycles || 0) * 240) / bpm
  const files = mixFiles(project)
  function cancel() {
    controller.current?.abort()
    controller.current = null
    close()
  }
  async function start(e) {
    e.preventDefault()
    if (!files.some((f) => f.volume > 0)) {
      fail('Add a pattern and unmute at least one layer.')
      return
    }
    const c = (controller.current = new AbortController())
    report(0)
    fail('')
    try {
      const warnings = new Set()
      const blob = await renderAudio({
        files,
        onWarning: (e) => warnings.add(e.message),
        bpm: project.bpm,
        patches: project.patches,
        format,
        cycles: +cycles,
        signal: c.signal,
        onProgress: (p) => report(clamp(p, 0, 1)),
      })
      if (c.signal.aborted) return
      download(project.name + '.' + format, blob)
      close()
      notify(format.toUpperCase() + ' exported' + (warnings.size ? ' · ' + [...warnings][0] : ''))
    } catch (e) {
      if (!c.signal.aborted) {
        fail(e.message)
        report(null)
      }
    }
  }
  return (
    <Modal title="Export audio" onClose={cancel}>
      <form onSubmit={start}>
        <p>
          {project.name} · {files.filter((f) => f.volume > 0).length} audible layers
        </p>
        <div className="switcher">
          {['wav', 'mp3'].map((f) => (
            <button
              disabled={busy}
              type="button"
              key={f}
              onClick={() => setFormat(f)}
              className={format === f ? 'active' : ''}
            >
              {f.toUpperCase()}
            </button>
          ))}
        </div>
        <p>Stereo · 44.1 kHz · {format === 'wav' ? '16-bit PCM' : '192 kbps'} · Peak normalized</p>
        <div className="dialog-line">
          <label htmlFor="cycles">Cycles</label>
          <input
            id="cycles"
            required
            type="number"
            disabled={busy}
            value={cycles}
            min="1"
            step="1"
            onChange={(e) => setCycles(e.target.value)}
          />
        </div>
        <small>
          About {Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, '0')} at{' '}
          {+bpm.toFixed(2)} BPM. Code can override tempo. Up to 10 minutes.
        </small>
        <p>Runs all project code from the start with current mix levels. Only export code you trust.</p>
        {error && <p className="failure">{error}</p>}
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
function ImportDialog({ close, load }) {
  const [error, fail] = useState(''),
    [hover, setHover] = useState(false)
  const input = useRef()
  async function read(files) {
    if (!files.length) return
    try {
      await load([...files])
      close()
    } catch (e) {
      fail(e.message)
    }
  }
  return (
    <Modal title="Import" onClose={close}>
      <input
        hidden
        ref={input}
        type="file"
        multiple
        accept=".strudel,.js,.mjs,.txt,.json,.zip"
        onChange={(e) => {
          read(e.target.files)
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
          read(e.dataTransfer.files)
        }}
      >
        <Upload size={24} /> Drop files or click to browse
      </button>
      <p className="info-row">
        <FileCode2 /> Add code files or a ZIP of patterns to this project.
      </p>
      <p className="info-row">
        <AudioLines /> Load a Phase sound from a .patch.json file.
      </p>
      <p className="info-row">
        <FolderOpen /> Restore a .phase.json backup as a new project.
      </p>
      <small>Strudel code runs JavaScript on playback and audio export. Only run code you trust.</small>
      {error && <p className="failure">{error}</p>}
    </Modal>
  )
}
export function ExportMenu({ project, active, sound, setDialog }) {
  return (
    <>
      <button onClick={() => setDialog({ kind: 'audio' })}>
        <Music2 /> Export audio <small>WAV / MP3</small>
      </button>
      <hr />
      {active && (
        <button onClick={() => download(active.name, active.code, 'text/plain')}>
          <FileCode2 /> Current file <small>.{active.name.split('.').pop()}</small>
        </button>
      )}
      <button
        onClick={() =>
          download(
            project.name + ' - Code.zip',
            zipSync(Object.fromEntries(project.files.map((f) => [f.name, strToU8(f.code)]))),
            'application/zip',
          )
        }
      >
        <FolderArchive /> All code <small>.zip</small>
      </button>
      {sound && (
        <button onClick={() => download(sound.slug + '.patch.json', JSON.stringify(sound, null, 2))}>
          <AudioLines /> Current sound <small>.patch.json</small>
        </button>
      )}
      <hr />
      <button
        onClick={() =>
          download(project.name + '.phase.json', JSON.stringify(exportProject(project), null, 2))
        }
      >
        <FolderOpen /> Project backup <small>.phase.json</small>
      </button>
    </>
  )
}
export default function Dialogs(props) {
  const { dialog: d, close, prefs, setPrefs } = props
  if (!d) return null
  if (d.kind === 'import') return <ImportDialog {...props} />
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
        <div className="dialog-line">
          Editor font size{' '}
          <select
            title="Font size"
            aria-label="Font size"
            value={prefs.font}
            onChange={(e) => setPrefs({ ...prefs, font: +e.target.value })}
          >
            {[12, 13, 14, 15, 16, 17, 18, 20, 22].map((n) => (
              <option key={n} value={n}>
                {n} px
              </option>
            ))}
          </select>
        </div>
        {['wrap', 'minimap'].map((key, i) => (
          <label className="dialog-line" key={key}>
            {['Wrap long lines', 'Show minimap'][i]}
            <input
              type="checkbox"
              checked={prefs[key]}
              onChange={() => setPrefs({ ...prefs, [key]: !prefs[key] })}
            />
          </label>
        ))}
        <p>
          Projects and sounds autosave in this browser. To move a project here, choose Export → Project backup in your other copy of Phase, then import the .phase.json file here.
        </p>
        <small>Phase 1.0 · Built with Strudel · AGPL-3.0-or-later</small>
      </Modal>
    )
  return <NameDialog dialog={d} close={close} />
}
