import React, { useMemo, useState } from 'react'
import { CodeXml, Drum, Piano } from 'lucide-react'
import { sampleSounds } from '../sampler/instrument'
import { Modal } from '../ui'
import { advancedPhrase, phraseKind, readPhrase } from './code'
import './visual.css'

export function PatternIcon({ kind }) {
  return kind === 'drums' ? <Drum /> : kind === 'notes' ? <Piano /> : <CodeXml />
}

export default function CodePreview({ file, project, apply, detach, close }) {
  const pattern = project.patterns.find(p => p.id === file.id)
  const locked = advancedPhrase(pattern.phrase)
  const key = JSON.stringify(['phase.preview', project.id, file.id, project.revision])
  const [source, setSource] = useState(() => {
    try { return locked ? file.code : sessionStorage.getItem(key) ?? file.code } catch { return file.code }
  })
  const [error, fail] = useState('')
  const parsed = useMemo(() => !locked && readPhrase(source, [...project.patches, ...sampleSounds(project.instruments)], project), [source, project.patches, project.instruments, project.sampleLocks, locked])
  function applyLiteral() {
    const phrase = parsed.phrase
    const kind = phrase.events.length ? phraseKind(phrase) : file.kind
    // Code describes events only. Retain empty lanes and resolution.
    apply({ kind, phrase: kind === file.kind ? { ...pattern.phrase, ...phrase } : phrase })
  }
  function change(value) {
    setSource(value)
    fail('')
    try { sessionStorage.setItem(key, value) } catch { fail('The browser could not save this draft.') }
  }
  function finish(action) {
    try {
      action?.()
      try { sessionStorage.removeItem(key) } catch {}
      close()
    } catch (e) { fail(e.message) }
  }
  const cancel = () => finish()
  return (
    <Modal title="View Code" width={680} onClose={cancel}>
      {locked ? <p>Swing, chance or rolls make this preview read-only. Choose <strong>Keep as code</strong> to edit a separate muted copy.
        The grid stays linked to its clips.</p> : <p>Edit notes, drums, rests and stacks. <strong>Apply changes</strong> updates the grid and all linked clips.
        <strong> Keep as code</strong> saves your text in a separate muted pattern.</p>}
      <textarea readOnly={locked} className="phrase-code" aria-label="Phrase code" spellCheck={false} autoCapitalize="off"
        autoCorrect="off" value={source} onChange={e => change(e.target.value)} />
      {locked ? null : parsed.ok ? <small>{parsed.phrase.events.length} events · {parsed.phrase.length} ticks</small>
        : <p className="failure" role="alert">{parsed.reason}</p>}
      {error && <p className="failure" role="alert">{error}</p>}
      <footer className="phrase-actions">
        <button className="secondary" onClick={cancel}>Cancel</button>
        <button className="secondary" onClick={() => finish(() => detach(source))}>Keep as code</button>
        {!locked && <button className="primary" disabled={!parsed.ok || source === file.code}
          onClick={() => finish(applyLiteral)}>Apply changes</button>}
      </footer>
    </Modal>
  )
}
