import Dependencies from './Dependencies.jsx'
import { lockedRegistry } from '../strudel/sampleMaps'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, Globe, Piano, Play, Search, Square, Trash2 } from 'lucide-react'
import { createSampleHost, sampleFolder, sampleURL, speechRequest, previewPack } from '../platform/sampleSources'
import { modeledKit } from '../synthDrums'
import { supportsSound } from '../synthVoices'
import { Modal, IconButton } from '../ui'

const empty = {version:1, defaults:false, sources:[], folders:[]}

function Permission({ request }) {
  const { origin, url, answer } = request
  const speech = speechRequest(url)
  return <Modal title="Sample permission" onClose={() => answer(false)}>
    <p>Allow sample requests to <strong>{origin}</strong> while this project is open?</p>
    <p className="pack-url">{url}</p>
    <small>The host sees your IP address, the full URL and any words in it. Requests omit cookies and the referring page.
      Permissions stay on this device. Revoke access under Samples → Packs.</small>
    {speech && <p>Shabda may send these words to Google Cloud for speech synthesis. <strong>{decodeURIComponent(new URL(url).pathname).split('/').at(-1).replace(/\.json$/,'')}</strong></p>}
    <footer>
      <button className="secondary" onClick={() => answer(false)}>Deny</button>
      <button className="primary" onClick={() => answer(true)}>Allow origin</button>
    </footer>
  </Modal>
}

export function useSampleHost(id) {
  const [queue, setQueue] = useState([])
  const [status, setStatus] = useState('')
  const host = useMemo(() => createSampleHost({
    ask: ({ origin, url, signal }) => new Promise(resolve => {
      const abort = () => answer(false)
      const answer = value => {
        signal.removeEventListener('abort',abort)
        setQueue(q => q.filter(row => row.answer !== answer))
        resolve(value)
      }
      signal.addEventListener('abort',abort,{ once:true })
      setQueue(q => [...q,{ origin, url, answer }])
    }),
    progress: setStatus,
  }), [id])
  return { host, status, permission: queue[0] && <Permission request={queue[0]} /> }
}

export default function Packs({ song, sampleHost: host, readAsset, prefs, update, status }) {
  const packs = song.samplePacks ?? empty
  const [url, setUrl] = useState('')
  const [query, search] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState('')
  const [limit, show] = useState(40)
  const [origins, review] = useState(host.origins)
  const pending = useRef()
  const input = useRef()
  const fontInput = useRef()
  const reconnect = useRef()
  const [connected, setConnected] = useState('')
  const locked = useMemo(()=>[...lockedRegistry(song).values()],[song.sampleLocks])
  const entries = host.list().length ? host.list() : locked
  const conflicts = entries.map(entry => entry.name).filter(name =>
    supportsSound(name, song.patches, song.instruments) || modeledKit(...name.split('_',2)))
  const list = entries.filter(entry => entry.name.includes(query.trim().toLowerCase()))
  const count = host.stats()
  useEffect(() => {
    function stop() { pending.current?.abort() }
    window.addEventListener('pagehide',stop)
    return () => {
      window.removeEventListener('pagehide',stop)
      stop()
    }
  }, [])
  async function run(label, task) {
    const control = new AbortController()
    pending.current?.abort()
    pending.current = control
    setBusy(label)
    fail('')
    setConnected('')
    try {
      await task(control.signal)
    } catch (cause) {
      if (!control.signal.aborted) fail(cause.message)
    } finally {
      if (pending.current === control) {
        setBusy('')
        review(host.origins())
      }
    }
  }
  function load(changes, handles) {
    run('Loading sample maps', signal => applyPack(changes, handles, signal))
  }
  async function applyPack(changes, handles, signal) {
    if (changes && song.sampleLocks && (changes.defaults===false || changes.sources?.length < packs.sources.length ||
        changes.folders && packs.folders.some(f=>!changes.folders.includes(f))))
      throw Error('Remove pins before removing a source or replacing a folder.')
    const next = {...packs, ...changes}
    for (const spec of next.sources) sampleURL(spec)
    const stage = host.begin({...song, samplePacks:next},{signal, readAsset})
    await stage.setup()
    signal.throwIfAborted()
    if (changes) update(undefined,[{type:'samplePacks',targetId:song.id,payload:next}])
    if (handles) host.remember(handles)
    stage.commit()
    setUrl('')
    search('')
  }
  function chooseFont(file) {
    const previous = reconnect.current
    run('Reading WebAudioFont', async signal => {
      const { importSoundfont } = await import('../strudel/soundfonts.js')
      const preset = await importSoundfont(file, previous?.id)
      signal.throwIfAborted()
      const { folder, handles } = preset
      if (previous) {
        await host.reconnectFolder(song, previous.id, preset, signal)
        setConnected(previous.name+' reconnected')
        return
      }
      if (packs.folders.some(f => f.name === folder.name))
        throw Error(folder.name + ' is already in this project. Reconnect or remove it first.')
      await applyPack({ folders:[...packs.folders, folder] }, handles, signal)
      setConnected('Ready · note("c4 e4 g4").s("' + folder.name + '")')
    })
  }
  function choose(files) {
    try {
      const added = !reconnect.current && sampleFolder(files)
      const previous = reconnect.current || (song.sampleLocks && packs.folders.find(f=>f.name===added.folder.name))
      if (previous) return run('Checking folder',async signal=>{
        await host.reconnectFolder(song,previous.id,files,signal)
        setConnected(previous.name+' reconnected')
      })
      const {folder,handles} = added
      load({folders:[...packs.folders.filter(f => f.name !== folder.name),folder]},handles)
    } catch (cause) { fail(cause.message) }
  }
  function pick(folder) {
    reconnect.current = folder
    if (folder?.map._soundfont) fontInput.current.click()
    else input.current.click()
  }
  return <div className="packs">
    <label className="dialog-line">
      <span>Use Strudel samples<small>Strudel defaults and drum machines replace matching Phase sounds, including bd and piano.</small></span>
      <input type="checkbox" checked={packs.defaults} disabled={!!busy}
        onChange={e=>load({defaults:e.currentTarget.checked})} />
    </label>
    {!!conflicts.length && <details>
      <summary>Pack sounds override {conflicts.length} matching Phase {conflicts.length === 1 ? 'name' : 'names'}</summary>
      <small>{conflicts.join(', ')}</small>
    </details>}
    <form className="pack-form" onSubmit={e => {
      e.preventDefault()
      load({sources:[...new Set([...packs.sources,url.trim()])]})
    }}>
      <input value={url} aria-label="Sample source" onChange={e=>setUrl(e.target.value)}
        placeholder="Manifest URL or github:owner/repo" disabled={!!busy}/>
      <button className="primary" disabled={!!busy || !url.trim()}><Globe />Load</button>
    </form>
    <small>Try local: for the sampler server or shabda/speech:the_drum for speech. Play code containing samples() to see its sounds here.</small>
    <div className="pack-form">
      <input type="file" hidden multiple webkitdirectory="" ref={input} onChange={e=>{
        if (e.target.files.length) choose([...e.target.files])
        e.target.value = ''
      }} />
      <input type="file" hidden ref={fontInput} accept=".js,.json" aria-label="WebAudioFont preset" onChange={e=>{
        if (e.target.files.length) chooseFont(e.target.files[0])
        e.target.value = ''
      }} />
      <button disabled={!!busy} className="secondary" onClick={()=>pick()}><FolderOpen />Add folder</button>
      <button disabled={!!busy} className="secondary" onClick={()=>{
        reconnect.current = undefined
        fontInput.current.click()
      }}><Piano />Import WebAudioFont</button>
      <button disabled={!!busy} className="secondary" onClick={()=>load()}>Reload maps</button>
    </div>
    <small>WebAudioFont accepts local GM presets (.js or .json) up to 16 MiB. Phase reads sample data only.</small>
    <small>Pin selected audio to keep it offline. Remote hosts must allow CORS. Reconnect a folder after reopening to load its unpinned sounds.</small>
    {packs.sources.map(source => <div className="dialog-line" key={source}>
      <span>{source}</span>
      <IconButton title={'Remove '+source} disabled={!!busy} onClick={()=>load({sources:packs.sources.filter(s=>s!==source)})}><Trash2/></IconButton>
    </div>)}
    {packs.folders.map(folder => <div className="dialog-line" key={folder.id}>
      <span>{folder.name} · {folder.map._soundfont ? 'SoundFont' : 'folder'}</span>
      <button className="secondary" disabled={!!busy} onClick={()=>pick(folder)}>Reconnect</button>
      <IconButton title={'Remove '+folder.name} disabled={!!busy} onClick={()=>load({folders:packs.folders.filter(s=>s!==folder)})}><Trash2/></IconButton>
    </div>)}
    {origins.map(origin => <div className="dialog-line" key={origin}>
      <small>{origin}</small>
      <button className="secondary" disabled={!!busy} onClick={()=>{ host.revoke(origin); review(host.origins()) }}>Revoke</button>
    </div>)}
    {busy && <div role="status" className="dialog-line">
      <small>{busy} {status}</small>
      <button className="secondary" onClick={()=>pending.current.abort()}><Square/>Cancel</button>
    </div>}
    {error && <p className="failure" role="alert">{error}</p>}
    {connected && <small role="status">{connected}</small>}
    <Dependencies song={song} host={host} readAsset={readAsset} update={update} run={run} busy={busy}>
      {pin=><>
        <div className="sample-toolbar">
          <label className="sample-search"><Search size={17} />
            <input type="search" aria-label="Search packs" placeholder="Search bank or sound" value={query}
              onChange={e=>{search(e.target.value);show(40)}} />
          </label>
          <small>{list.length} sounds · {(count.bytes/1048576).toFixed(2)} MiB cached</small>
        </div>
        {!!list.length && <ul className="sample-list">
          {list.slice(0,limit).map(entry=><li key={entry.name} className="recording">
            <details>
              <summary>{entry.name} · {entry.zones.length>1 ? entry.zones.length+' roots' :
                entry.zones[0].urls.length + (entry.zones[0].urls.length===1?' variant':' variants')}</summary>
              <small>{entry.attribution} · {entry.license}</small>
              {entry.zones.map(zone=> <div key={zone.root+'-'+zone.note}>
                {zone.note && <strong>{zone.note}</strong>}
                {zone.urls.map((path,index)=><div className="sample-summary" key={index}>
                  <IconButton title={'Preview '+entry.name+' '+(zone.note??'')+':'+index} disabled={!!busy}
                    onClick={()=>run('Previewing '+entry.name,signal=>previewPack(host,song,entry,zone,index,readAsset,prefs.volume,signal))}>
                    <Play/>
                  </IconButton>
                  <small>{index} · {path}</small>
                  <button className="secondary" disabled={!!busy} onClick={()=>pin(entry,zone,index)}>Pin</button>
                </div>)}
              </div>)}
            </details>
          </li>)}
          {list.length>limit && <li className="recording"><button className="secondary" onClick={()=>show(limit+40)}>Show more</button></li>}
        </ul>}
      </>}
    </Dependencies>
  </div>
}
