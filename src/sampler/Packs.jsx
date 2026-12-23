import { programs } from '../strudel/programs.js'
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
  if (request.orchestra) {
    const review = request.orchestra === 'review'
    return <Modal key={request.orchestra} title={review ? 'Review Csound orchestra' : 'Load Csound orchestra'} width={600} onClose={() => answer(false)}>
      <p>{review ? 'Review this instrument code. Only run orchestras you trust.' :
        'This host will see your IP address and the requested URL. Phase will show the code before running it.'}</p>
      <p className="pack-url">{url}</p>
      {review && <pre className="orchestra-review" tabIndex={0}>{request.text}</pre>}
      <small>Approval applies to this run only.</small>
      <footer>
        <button className="secondary" onClick={() => answer(false)}>Deny</button>
        <button className="primary" onClick={() => answer(true)}>{review ? 'Run this orchestra' : 'Fetch orchestra'}</button>
      </footer>
    </Modal>
  }
  const speech = speechRequest(url)
  return <Modal title="Sample permission" onClose={() => answer(false)}>
    <p>Allow sample requests to <strong>{origin}</strong> while this project is open?</p>
    <p className="pack-url">{url}</p>
    <small>The host sees your IP address, the full URL and any words in it. Requests omit cookies and the referring page.
      Permissions stay on this device. Revoke access under Sample library → Packs.</small>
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
    ask: ({ origin, url, signal, orchestra, text }) => new Promise(resolve => {
      const abort = () => answer(false)
      const answer = value => {
        signal.removeEventListener('abort',abort)
        setQueue(q => q.filter(row => row.answer !== answer))
        resolve(value)
      }
      signal.addEventListener('abort',abort,{ once:true })
      setQueue(q => [...q,{ origin, url, orchestra, text, answer }])
    }),
    progress: setStatus,
  }), [id])
  return { host, status, permission: queue[0] && <Permission request={queue[0]} /> }
}

export default function Packs({ song, sampleHost: host, readAsset, prefs, update, status, initialProgram }) {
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
  const bankInput = useRef()
  const waveInput = useRef()
  const [bank, setBank] = useState(null)
  const [program, setProgram] = useState(initialProgram ?? 0)
  const programSelect = useRef()
  useEffect(() => {
    if (initialProgram != null) programSelect.current.focus()
  }, [initialProgram])
  const [frame, setFrame] = useState(2048)
  const waveKind = useRef()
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
  function importSource(file, previous, kind, index) {
    setBank(null)
    run(kind === 'gm' ? 'Downloading preset' : 'Reading instrument', async signal => {
      const { importSoundfont, importWave, fontPrograms } = await import('../strudel/soundfonts.js')
      if (kind === 'gm') file = await host.begin(song,{signal,readAsset}).downloadFont(index)
      if (kind === 'bank' && !previous && index == null) {
        const choices = await fontPrograms(file)
        signal.throwIfAborted()
        setBank({ file, choices, index:choices[0].index })
        return
      }
      const preset = kind === 'table' || kind === 'ir'
        ? await importWave(file, kind, previous?.map._wave?.size ?? frame, previous?.id, previous?.name)
        : await importSoundfont(file, previous?.id, previous?.map._soundfont?.index ?? (kind === 'bank' ? index : undefined), previous?.map._soundfont)
      if (kind === 'gm') {
        if (preset.folder.name !== programs[index]) throw Error('Unexpected instrument from this source.')
        preset.folder.map._soundfont.download = index
      }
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
      const zones = Object.values(folder.map._soundfont?.zones ?? {})
      const atDefault = zones.filter(z => (z.velocityLow ?? 0) <= 90 && (z.velocityHigh ?? 127) >= 90)
      const lead = atDefault[0] ?? zones[0]
      const notes = lead && ![60,64,67].every(p=>atDefault.some(z=>z.low<=p && p<=z.high))
        ? Math.round((lead.low+lead.high)/2) : '"c4 e4 g4"'
      const velocity = lead && !atDefault.length
        ? '.velocity(' + ((lead.velocityLow + lead.velocityHigh) / 254).toFixed(4) + ')' : ''
      const sweep = kind === 'table' && handles.size > 1
      const example = kind === 'ir' ? 's("bd sd").room(0.6).ir("' + folder.name + '")'
        : 'note(' + notes + ').s("' + folder.name + '")' + (sweep ? '.wt(0).wtrate(1).wtdepth(1)' : kind === 'table' ? '.wt(0.5)' : velocity)
      setConnected('Ready · ' + example)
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
    if (folder?.map._wave) {
      waveKind.current = folder.map._wave.kind
      waveInput.current.click()
    }
    else if (folder?.map._soundfont?.index != null) bankInput.current.click()
    else if (folder?.map._soundfont?.download != null) importSource(null,folder,'gm',folder.map._soundfont.download)
    else if (folder?.map._soundfont) fontInput.current.click()
    else input.current.click()
  }
  return <div className="packs">
    <label className="dialog-line">
      <span>Use Strudel samples<small>Use Strudel’s library for matching sounds such as <code>bd</code> and <code>piano</code>.</small></span>
      <input type="checkbox" checked={packs.defaults} disabled={!!busy}
        onChange={e=>load({defaults:e.currentTarget.checked})} />
    </label>
    {!!conflicts.length && <details>
      <summary>Pack sounds override {conflicts.length} matching Phase {conflicts.length === 1 ? 'name' : 'names'}</summary>
      <small>{conflicts.join(', ')}</small>
    </details>}
    <h3>Add a sample pack</h3>
    <form className="pack-form" onSubmit={e => {
      e.preventDefault()
      load({sources:[...new Set([...packs.sources,url.trim()])]})
    }}>
      <input value={url} aria-label="Sample source" onChange={e=>setUrl(e.target.value)}
        placeholder="Manifest URL or github:owner/repo" disabled={!!busy}/>
      <button className="primary" disabled={!!busy || !url.trim()}><Globe />Load</button>
    </form>
    <details className="pack-examples">
      <summary>Which sources can I use?</summary>
      <small>Paste a link to a sample manifest, use <code>local:</code> for a sampler server or try <code>shabda/speech:the_drum</code> for speech. Sounds loaded with <code>samples()</code> appear here after playback.</small>
    </details>
    <div className="pack-form">
      <input type="file" hidden multiple webkitdirectory="" ref={input} onChange={e=>{
        if (e.target.files.length) choose([...e.target.files])
        e.target.value = ''
      }} />
      <input type="file" hidden ref={fontInput} accept=".js,.json" aria-label="WebAudioFont preset" onChange={e=>{
        if (e.target.files.length) importSource(e.target.files[0],reconnect.current,'font')
        e.target.value = ''
      }} />
      <button disabled={!!busy} className="secondary" onClick={()=>pick()}><FolderOpen />Add folder</button>
      <button disabled={!!busy} className="secondary" onClick={()=>{
        reconnect.current = undefined
        fontInput.current.click()
      }}><Piano />Import WebAudioFont</button>
      <button disabled={!!busy} className="secondary" onClick={()=>load()}>Reload maps</button>
    </div>
    <small>WebAudioFont reads only the sample data in local GM presets (.js or .json, up to 16 MiB).</small>
    <details className="pack-import" open={initialProgram != null}>
      <summary>More sound sources</summary>
      <input type="file" hidden ref={bankInput} accept=".sf2" aria-label="SoundFont bank" onChange={e=>{
        if (e.target.files.length) importSource(e.target.files[0],reconnect.current,'bank')
        e.target.value = ''
      }} />
      <input type="file" hidden ref={waveInput} accept=".wav" aria-label="WAV source" onChange={e=>{
        if (e.target.files.length) importSource(e.target.files[0],reconnect.current,waveKind.current)
        e.target.value = ''
      }} />
      <div className="pack-form">
        <button className="secondary" disabled={!!busy} onClick={()=>{reconnect.current=undefined; bankInput.current.click()}}>Open SF2 bank</button>
        <button className="secondary" disabled={!!busy} onClick={()=>{reconnect.current=undefined; waveKind.current='ir'; waveInput.current.click()}}>Import impulse response</button>
      </div>
      <small>SF2 plays all layers matching the key and velocity. Try <code>.velocity(0.5)</code> to change the default of MIDI 90. Impulse responses accept mono or stereo WAVs up to 12 seconds.</small>
      {bank && <div className="pack-form">
        <select aria-label="SF2 preset" value={bank.index} onChange={e=>setBank({...bank,index:+e.target.value})}>
          {bank.choices.map(x=><option key={x.index} value={x.index}>{x.bank} · {x.program} · {x.name}</option>)}
        </select>
        <button className="primary" disabled={!!busy} onClick={()=>importSource(bank.file,null,'bank',bank.index)}>Import preset</button>
      </div>}
      <div className="pack-form">
        <select aria-label="Samples per cycle" value={frame} onChange={e=>setFrame(+e.target.value)}>
          {[0,256,512,1024,2048,4096].map(n=><option key={n} value={n}>{n?n+' samples per cycle':'One cycle per WAV'}</option>)}
        </select>
        <button className="secondary" disabled={!!busy} onClick={()=>{reconnect.current=undefined;waveKind.current='table';waveInput.current.click()}}>Import wavetable</button>
      </div>
      <small>Use a WAV with up to 256 equal cycles. Blend with <code>.wt(0.5)</code> or sweep with <code>.wt(0).wtrate(1).wtdepth(1)</code>.</small>
      <div className="pack-form">
        <select ref={programSelect} aria-label="General MIDI instrument" value={program} onChange={e=>setProgram(+e.target.value)}>
          {programs.map((name,i)=><option key={i} value={i}>{i} · {name}</option>)}
        </select>
        <button className="secondary" disabled={!!busy} onClick={()=>importSource(null,null,'gm',program)}>Download GM preset</button>
      </div>
      <small>Fetch one preset from felixroos.github.io. Check the sample license before sharing.</small>
    </details>
    <small>Pin sounds for offline use. Reconnect folders to play unpinned sounds after reopening. Remote sources must allow CORS.</small>
    {packs.sources.map(source => <div className="dialog-line" key={source}>
      <span>{source}</span>
      <IconButton title={'Remove '+source} disabled={!!busy} onClick={()=>load({sources:packs.sources.filter(s=>s!==source)})}><Trash2/></IconButton>
    </div>)}
    {packs.folders.map(folder => <div className="dialog-line" key={folder.id}>
      <span>{folder.name} · {folder.map._soundfont ? 'SoundFont' : folder.map._wave?.kind === 'table' ? 'wavetable' : folder.map._wave ? 'impulse response' : 'folder'}</span>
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
          {!!entries.length && <label className="sample-search"><Search size={17} />
            <input type="search" aria-label="Search packs" placeholder="Search bank or sound" value={query}
              onChange={e=>{search(e.target.value);show(40)}} />
          </label>}
          <small>{list.length} {list.length === 1 ? 'sound' : 'sounds'} · {(count.bytes/1048576).toFixed(2)} MiB cached</small>
        </div>
        {!!entries.length && !list.length && <div className="sample-empty">
          <strong>No matching sounds</strong>
          <button className="secondary" onClick={()=>{search('');show(40)}}>Clear search</button>
        </div>}
        {!!list.length && <ul className="sample-list">
          {list.slice(0,limit).map(entry=><li key={entry.name} className="recording">
            <details>
              <summary>{entry.name} · {entry.layered ? entry.zones.length+' SF2 zones' : entry.zones.length>1 ? entry.zones.length+' roots' :
                entry.zones[0].urls.length + (entry.zones[0].urls.length===1?' variant':' variants')}</summary>
              <small>{entry.attribution} · {entry.license}</small>
              {entry.zones.map(zone=> <div key={zone.root+'-'+zone.note}>
                {entry.layered
                  ? <strong>Keys {zone.soundfont.low}–{zone.soundfont.high} · Velocity {zone.soundfont.velocityLow ?? 0}–{zone.soundfont.velocityHigh ?? 127}</strong>
                  : zone.note && <strong>{zone.note}</strong>}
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
