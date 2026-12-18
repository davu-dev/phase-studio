import Packs from './Packs'
import React, { useEffect, useRef, useState } from 'react'
import { AudioLines, Link, Play, Search, Square, Tags, Trash2, Upload } from 'lucide-react'
import { IconButton, Modal } from '../ui'
import { previewWav, verifyWav } from '../platform/media'
import { isRecording, recordingAccept } from '../platform/recordingImport'
import './library.css'

function Recording({ asset, ready, playing, toggle, relink, edit, actions }) {
  const tags = (asset.tags || []).join(', ')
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
        <input key={tags} aria-label={'Tags for ' + asset.name} defaultValue={tags} placeholder="Tags, separated by commas"
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          onBlur={e => {
            const values = [...new Set(e.target.value.split(',').map(s => s.trim()).filter(Boolean))]
            const text = values.join(', ')
            if (text !== tags) edit('tags', { tags: values })
            e.target.value = text
          }} />
      </label>
      {ready && actions?.(asset)}
    </li>
  )
}

export default function Library({ song, readAsset, load, update, close, prefs, actions, sampleHost, sampleStatus }) {
  const [packs, showPacks] = useState(false)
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
    if (busy) return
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
  }, [song.assets, readAsset, busy])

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
      fail(type === 'remove' ? 'This recording is still in use. Remove its references first.' : error.message)
    }
  }
  return (
    <Modal title="Sample library" width={610} onClose={close}>
      <div className="library-tabs">
        <button className={packs ? 'secondary':'primary'} onClick={()=>showPacks(false)}>Recordings</button>
        <button className={packs ? 'primary':'secondary'} disabled={busy} onClick={()=>{ preview.current?.abort(); showPacks(true) }}>Packs</button>
      </div>
      {packs ? <Packs song={song} sampleHost={sampleHost} readAsset={readAsset} prefs={prefs} status={sampleStatus} update={update} /> :
        <div className={hover ? 'recording-drop' : ''}
          onDragOver={e => { e.preventDefault(); setHover(!busy) }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setHover(false) }}
          onDrop={e => { e.preventDefault(); setHover(false); add([...e.dataTransfer.files]) }}>
          <div className="sample-toolbar">
            <label className="sample-search"><Search size={17} />
              <input type="search" aria-label="Search samples" placeholder="Search" title="Search by name or tag" value={query}
                onChange={e => search(e.target.value)} />
            </label>
            <input hidden ref={input} type="file" multiple accept={recordingAccept} onChange={e => {
              add([...e.target.files], target.current)
              e.target.value = ''
            }} />
            <button disabled={busy} className="primary" title="Import audio or video" onClick={() => choose()}><Upload />Add sample</button>
          </div>
          {!!song.assets.length && !busy && <small className="sample-hint">Drop audio or video here to add samples as WAVs up to 64 MiB each.</small>}
          {busy && <p role="status">{progress}</p>}
          {error && <p className="failure" role="alert">{error}</p>}
          {files.length ? <ul className="sample-list">
            {files.map(asset => <Recording key={asset.id} asset={asset} ready={status.get(asset.id)}
              playing={playing === asset.id} toggle={() => toggle(asset)} actions={actions}
              relink={() => choose(asset.id)} edit={(...args) => edit(asset, ...args)} />)}
          </ul> : <div className="sample-empty">
            <AudioLines size={32} />
            <strong>{query ? 'No matching recordings' : 'Drop audio or video here'}</strong>
            <small>{query ? 'Try another name or tag.' : 'MP3, MP4 and other supported files convert to WAV on this device.'}</small>
            {!query && <small>Up to 64 MiB per WAV</small>}
          </div>}
          {!!song.assets.length && <small>{song.assets.length} {song.assets.length === 1 ? 'sample' : 'samples'} ·
            {' '}{(total / 1048576).toFixed(2)} MiB · Project backups include the WAV files</small>}
        </div>}
    </Modal>
  )
}
