import { musicalKeys, musicalTags, setMusicalTag } from '../musicTags'
import Packs from './Packs'
import StrudelSounds from './StrudelSounds'
import React, { useEffect, useRef, useState } from 'react'
import { AudioLines, Boxes, Headphones, Link, Play, Search, Square, Tags, Trash2, Upload } from 'lucide-react'
import { IconButton, Modal } from '../ui'
import { previewWav, verifyWav } from '../platform/media'
import { isRecording, recordingAccept } from '../platform/recordingImport'
import './library.css'

function Recording({ asset, ready, playing, toggle, relink, edit, actions }) {
  const tags = (asset.tags || []).join(', ')
  const { bpm, key } = musicalTags(asset)
  function tag(field, value) {
    edit('tags', { tags:setMusicalTag(asset, field, value) })
  }
  const duration = asset.frames / asset.sampleRate
  return (
    <li className={'recording' + (playing ? ' playing' : '')}>
      <div className="sample-summary">
        <IconButton className="sample-play" title={(playing ? 'Stop ' : 'Preview ') + asset.name}
          disabled={!ready} onClick={toggle}>
          {playing ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
        </IconButton>
        <div className="sample-info">
          <strong>{asset.name}</strong>
          <small>
            {asset.channels === 1 ? 'Mono' : 'Stereo'} · {asset.sampleRate / 1000} kHz · {duration.toFixed(2)} s
            {ready === undefined && ' · Checking…'}
          </small>
        </div>
        <IconButton title={'Remove ' + asset.name} onClick={() => edit('remove')}><Trash2 /></IconButton>
      </div>
      {ready === false && <div className="sample-relink">
        <small>Offline · {asset.id.slice(0, 10)}</small>
        <button className="secondary" title="Choose the original file or the WAV from a backup" onClick={relink}><Link />Relink WAV</button>
      </div>}
      <label className="sample-tags">
        <Tags size={16} />
        <input key={tags} aria-label={'Tags for ' + asset.name} defaultValue={tags} placeholder="Add tags, separated by commas"
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          onBlur={e => {
            const values = [...new Set(e.target.value.split(',').map(s => s.trim()).filter(Boolean))]
            const text = values.join(', ')
            if (text !== tags) edit('tags', { tags: values })
            e.target.value = text
          }} />
      </label>
      <div className="musical-tags">
        <label data-tip="Original tempo of this sample. Leave blank for free time or an unknown tempo.">BPM
          <input type="number" key={bpm} min="0.01" max="999" step="any" aria-label={'Source BPM for ' + asset.name}
            placeholder="—" defaultValue={bpm ?? ''} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
            onBlur={e => {
              const el = e.currentTarget
              const value = el.value === '' ? null : el.valueAsNumber
              if (el.validity.valid && value !== bpm) tag('bpm', value)
              el.value = bpm ?? ''
            }} />
        </label>
        <label data-tip="Musical key of the source recording. This tag does not change tuning.">Key
          <select aria-label={'Source key for ' + asset.name} value={key || ''} onChange={e => tag('key',e.target.value)}>
            <option value="">Unknown</option>
            {musicalKeys.map(k => <option key={k}>{k}</option>)}
          </select>
        </label>
      </div>
      {ready && actions?.(asset)}
    </li>
  )
}

export default function Library({ song, readAsset, load, update, close, prefs, actions, sampleHost, sampleStatus, dialog }) {
  const [section, setSection] = useState(dialog?.section ?? 'recordings')
  const [program, setProgram] = useState()
  const [query, search] = useState('')
  const [status, setStatus] = useState(new Map())
  const [progress, setProgress] = useState('')
  const [hover, setHover] = useState(false)
  const busy = !!progress
  const [playing, setPlaying] = useState(null)
  const [error, fail] = useState('')
  const input = useRef(), target = useRef(), pending = useRef(), preview = useRef()
  const files = song.assets.filter(a => [a.name, ...(a.tags || [])].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const total = song.assets.reduce((size, a) => size + a.byteLength, 0)
  useEffect(() => {
    if (busy || section !== 'recordings') return
    let canceled = false
    async function check() {
      const next = new Map()
      for (const asset of song.assets) {
        try {
          await verifyWav(asset, await readAsset(asset.id))
          next.set(asset.id, true)
        } catch {
          next.set(asset.id, false)
        }
        if (canceled) return
      }
      setStatus(next)
    }
    check()
    return () => { canceled = true }
  }, [song.assets, readAsset, busy, section])

  useEffect(() => {
    function stop() {
      preview.current?.abort()
      pending.current?.abort()
    }
    window.addEventListener('pagehide', stop)
    return () => {
      stop()
      window.removeEventListener('pagehide', stop)
    }
  }, [])

  async function toggle(asset) {
    preview.current?.abort()
    setPlaying(null)
    if (playing === asset.id) return
    const controller = new AbortController()
    preview.current = controller
    fail('')
    setPlaying(asset.id)
    try {
      await previewWav(asset, readAsset, prefs.volume, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) fail(error.message)
    } finally {
      if (preview.current === controller) setPlaying(null)
    }
  }
  function choose(id) {
    if (busy) return
    target.current = id
    input.current.multiple = !id
    input.current.click()
  }
  async function add(files, relinkId) {
    if (!files.length || busy) return
    fail('')
    if (!files.every(isRecording)) return fail('Choose an audio file or a video with sound.')
    const controller = new AbortController()
    pending.current?.abort()
    pending.current = controller
    setProgress('Reading files…')
    try {
      await load(files, controller.signal, { relinkId, onStatus: setProgress })
      search('')
    } catch (error) {
      if (!controller.signal.aborted) fail(error.message)
    } finally {
      if (!controller.signal.aborted) setProgress('')
    }
  }
  function edit(asset, type, payload) {
    fail('')
    if (type === 'remove' && playing === asset.id) preview.current?.abort()
    try {
      update(undefined, [{ type, targetId: asset.id, payload }])
    } catch (error) {
      fail(type === 'remove' ? 'This recording is still in use. Remove the clips or instruments that use it first.' : error.message)
    }
  }
  function select(section, program) {
    preview.current?.abort()
    setProgram(program)
    setSection(section)
  }
  const addButton = <button disabled={busy} className="primary" title="Import audio or video" onClick={() => choose()}>
    <Upload />Add sample
  </button>
  return (
    <Modal title="Sample library" width={640} onClose={close}>
      <div className="library-tabs" role="group" aria-label="Library sections">
        <button aria-pressed={section === 'recordings'} onClick={()=>select('recordings')}><AudioLines/>Recordings</button>
        <button aria-pressed={section === 'strudel'} disabled={busy} onClick={()=>select('strudel')}><Headphones/>Strudel</button>
        <button aria-pressed={section === 'packs'} disabled={busy} onClick={()=>select('packs')}><Boxes/>Packs</button>
      </div>
      {section === 'strudel' ? <StrudelSounds song={song} host={sampleHost} readAsset={readAsset} volume={prefs.volume}
        initialQuery={dialog?.query} openPacks={program => select('packs', program)} /> :
      section === 'packs' ? <Packs song={song} sampleHost={sampleHost} readAsset={readAsset} prefs={prefs}
        status={sampleStatus} update={update} initialProgram={program} /> :
        <div className={hover ? 'recording-drop' : ''}
          onDragOver={e => { e.preventDefault(); setHover(!busy) }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setHover(false) }}
          onDrop={e => { e.preventDefault(); setHover(false); add([...e.dataTransfer.files]) }}>
          <input hidden ref={input} type="file" multiple accept={recordingAccept} onChange={e => {
            add([...e.target.files], target.current)
            e.target.value = ''
          }} />
          {!!song.assets.length && <div className="sample-toolbar">
            <label className="sample-search"><Search size={17} />
              <input type="search" aria-label="Search samples" placeholder="Search by name or tag" title="Search by name or tag" value={query}
                onChange={e => search(e.target.value)} />
            </label>
            {addButton}
          </div>}
          {!!song.assets.length && !busy && <small className="sample-hint">Drop audio or video here. Each WAV can be up to 64 MiB.</small>}
          {busy && <p role="status">{progress}</p>}
          {error && <p className="failure" role="alert">{error}</p>}
          {files.length ? <ul className="sample-list">
            {files.map(asset => <Recording key={asset.id} asset={asset} ready={status.get(asset.id)}
              playing={playing === asset.id} toggle={() => toggle(asset)} actions={actions}
              relink={() => choose(asset.id)} edit={(...args) => edit(asset, ...args)} />)}
          </ul> : <div className="sample-empty">
            {song.assets.length ? <>
              <Search size={28} />
              <strong>No matching recordings</strong>
              <small>Try another name or tag.</small>
              <button className="secondary" onClick={() => search('')}>Clear search</button>
            </> : <>
              <AudioLines size={34} />
              <strong>Drop audio or video here</strong>
              <span>Turn a recording into an instrument or place it on your timeline.</span>
              {addButton}
              <small>Files convert to WAV on this device. Up to 64 MiB per WAV.</small>
            </>}
          </div>}
          {!!song.assets.length && <small>{song.assets.length} {song.assets.length === 1 ? 'sample' : 'samples'} ·
            {' '}{(total / 1048576).toFixed(2)} MiB · Project backups include the WAV files</small>}
        </div>}
    </Modal>
  )
}
