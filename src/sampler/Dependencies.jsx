import React, { useEffect, useRef, useState } from 'react'
import { zonePitch } from '../strudel/sampleRegistry'
import { checkSpace, maxWavBytes } from '../platform/media'
import { checkBackupLimits } from '../studio/song'
import { download } from '../project'
import { planBundle } from '../studio/bundle'
import { originals, relink, sampleDependencies, verifyLocks, verifyOriginal } from './dependencies'

const confirmable = h => ['Local file','Redistribution unverified'].includes(h.license)
const compact = digest => digest.slice(0,12)
const label = hit => (hit.bank ? hit.bank+'_' : '') + hit.selector+':'+hit.index
const distinct = hits => [...new Map(hits.map(h=>[h.digest,h])).values()]

async function offlineCheck(song, readAsset, signal) {
  const missing = new Set(song.sampleLocks?.detached)
  await verifyLocks(song)
  const refs = originals(song)
  for (const hit of distinct(song.sampleLocks?.hits ?? [])) {
    signal.throwIfAborted()
    if (missing.has(hit.digest)) continue
    try {
      await verifyOriginal(refs.get(hit.digest),await readAsset(hit.digest))
    } catch {
      missing.add(hit.digest)
    }
  }
  return [...missing]
}

export function DependencyReport({song,range}) {
  const {external,missing,attributions} = sampleDependencies(song,range)
  return <div className="pack-url">
    {!!external.length && <p className="failure">External or redistribution unverified · {external.join(', ')}</p>}
    {!!missing.length && <p className="failure">Missing originals · {missing.map(compact).join(', ')}. Relink under Sample library → Packs.</p>}
    {!!attributions.length && <details><summary>Credits and licenses</summary>{attributions.map(a=><small key={a}>{a}</small>)}</details>}
    <small>Only pinned audio is portable. Dynamic names may need more files on Play. System speech and live network synthesis require a separate permitted capture.</small>
  </div>
}

export function BundleDownloads({song, readAsset}) {
  const [result,setResult] = useState()
  const [error,fail] = useState('')
  const [busy,setBusy] = useState(false)
  const control = useRef()
  useEffect(()=>{
    const request = new AbortController()
    control.current = request
    const {signal} = request
    setResult(undefined)
    fail('')
    async function prepare() {
      const missing = await offlineCheck(song,readAsset,signal)
      const copy = song.sampleLocks ? {...song,sampleLocks:{...song.sampleLocks,detached:missing}} : song
      const parts = await planBundle(copy)
      if (!signal.aborted) setResult({copy,parts})
    }
    prepare().catch(e=>{ if (!signal.aborted) fail(e.message) })
    return ()=>request.abort()
  },[song,readAsset])
  async function save(part) {
    const {signal} = control.current
    setBusy(true)
    fail('')
    try {
      const {incomplete,index,count} = part.manifest
      const suffix = (incomplete ? '.incomplete' : '') + (count>1 ? '.part-'+(index+1)+'-of-'+count : '')
      const file = await part.pack(readAsset,signal)
      if (!signal.aborted) download(song.name+suffix+'.phase.zip',file)
    } catch (e) {
      if (!signal.aborted) fail(e.message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  return <>
    {!result && !error && <p role="status">Checking originals…</p>}
    {error && <p className="failure" role="alert">{error}</p>}
    {result && <>
      <strong>{result.parts[0].manifest.incomplete ? 'Incomplete backup' : 'Project and permitted originals'}</strong>
      <DependencyReport song={result.copy}/>
      {result.parts.length>1 && <p>Download all {result.parts.length} parts and select them together on import.</p>}
      <div className="pack-form">
        {result.parts.map(part=><button key={part.manifest.index} className="primary" disabled={busy} onClick={()=>save(part)}>
          {result.parts.length>1 ? 'Download part '+(part.manifest.index+1)
            : part.manifest.incomplete ? 'Download incomplete project' : 'Download project'}
        </button>)}
      </div>
    </>}
  </>
}

export default function Dependencies({song, host, readAsset, update, busy, run, children}) {
  const locks = song.sampleLocks
  const [consent,confirm] = useState(false)
  const [missing,mark] = useState()
  const [review,setReview] = useState()
  const current = useRef()
  current.current = song
  const stats = host.stats()
  const pinned = distinct(locks?.hits ?? [])
  const played = host.choices()
  const hits = review?.sampleLocks.hits ?? [...played,...(locks?.hits ?? [])]
  useEffect(()=>{
    const request = new AbortController()
    mark(undefined)
    setReview(null)
    confirm(false)
    offlineCheck(song,readAsset,request.signal).then(ids=>{
      if (!request.signal.aborted) mark(ids)
    },()=>{ if (!request.signal.aborted) mark(pinned.map(h=>h.digest)) })
    return ()=>request.abort()
  },[song,readAsset])
  function check(signal) {
    signal.throwIfAborted()
    if (current.current !== song || host.stats().generation !== stats.generation)
      throw Error('Project or playback changed. Retry with the current samples.')
  }
  async function save({sampleLocks,bytes},signal) {
    const ids = new Set(sampleLocks.hits.map(h=>h.digest))
    if (!review && locks?.hits.some(h=>!ids.has(h.digest)))
      throw Error('This session no longer has every pinned choice. Refresh pins or play the saved version first.')
    if (consent) sampleLocks.confirmed = [...new Set(sampleLocks.hits.filter(confirmable).map(h=>h.digest))]
    else if (!review && locks) sampleLocks.confirmed = locks.confirmed.filter(id=>ids.has(id))
    if (!review && locks) sampleLocks.detached = locks.detached.filter(id=>ids.has(id))
    const next = {...song,sampleLocks}
    await verifyLocks(next)
    checkBackupLimits(next)
    const media = []
    let size = 0
    for (const asset of originals(next).values()) {
      if (!bytes.has(asset.id)) continue
      const raw = bytes.get(asset.id)
      media.push({asset,bytes:raw})
      size += raw.length
    }
    await checkSpace(size)
    check(signal)
    update(undefined,[{type:'sampleLocks',targetId:song.id,payload:sampleLocks}],media)
  }
  function pin(entry,zone,index) {
    run('Pinning '+entry.name,async signal=>{
      if (review) throw Error('Finish reviewing the new revision before adding more samples.')
      const stage = host.begin(song,{signal,readAsset})
      await stage.setup()
      if (stage.registry.get(entry.name)?.revision!==entry.revision) throw Error('Pin played samples first to include code-defined maps.')
      await stage.resolveSample(entry.name,'',index,zonePitch(zone))
      await save(stage.snapshot({onlyNew:true}),signal)
      stage.commit()
    })
  }
  function refresh() {
    run('Checking the latest sample files',async signal=>{
      const stage = host.begin(song,{signal,readAsset,refresh:true})
      await stage.setup()
      for (const hit of locks.hits) {
        if (!await stage.resolveSample(hit.selector,hit.bank,hit.variant ?? hit.index,{freq:hit.targetHz,velocity:hit.layerVelocity == null ? undefined : hit.layerVelocity/127}))
          throw Error('No longer available · '+label(hit)+'. The saved revision is unchanged.')
      }
      check(signal)
      confirm(false)
      setReview({...stage.snapshot(),generation:stats.generation})
    })
  }
  function replace(hit,file) {
    run('Checking original',async signal=>{
      if (!file || file.size>maxWavBytes) throw Error('Choose a single original up to 64 MiB.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const edit = await relink(song,hit.digest,bytes)
      await checkSpace(bytes.length)
      check(signal)
      update(undefined,[edit],[{asset:{id:hit.digest},bytes}])
    })
  }
  return <>
    {!!hits.length && <div className="pin-review">
      {pinned.length>0 && <strong>{!missing ? 'Checking pins…' : missing.length
        ? missing.length+' originals missing · relink below'
        : pinned.length+' pinned file'+(pinned.length===1?'':'s')+' ready offline'}</strong>}
      <small>Pin the audio you played or select individual variants below. Unpinned choices may require a connection.</small>
      <details open={!!missing?.length || !!review}>
        <summary>{review ? 'Review new revision' : 'Samples and rights'} · {distinct(hits).length} files</summary>
        {distinct(hits).map(hit=><div key={hit.digest} className="pin-original">
          <strong>{label(hit)} · {(hit.byteLength/1048576).toFixed(2)} MiB</strong>
          <small>{hit.attribution} · {hit.license} · {hit.rootHz.toFixed(2)} Hz</small>
          <small>{hit.url} · Revision {compact(hit.revision)} · SHA-256 {hit.digest}</small>
          {review && <small>Previous SHA-256 {locks.hits.find(h=>h.selector===hit.selector && h.bank===hit.bank &&
            (h.variant ?? h.index)===(hit.variant ?? hit.index) && h.targetHz===hit.targetHz && (hit.layerVelocity==null || h.url===hit.url))?.digest ?? 'new hit'}</small>}
          {!review && missing?.includes(hit.digest) && <label className="secondary">
            Missing · Relink {label(hit)}
            <input type="file" disabled={!!busy} onChange={e=>{
              replace(hit,e.target.files[0])
              e.target.value=''
            }}/>
          </label>}
        </div>)}
      </details>
      {hits.some(h=>confirmable(h) && (review || !locks?.confirmed.includes(h.digest))) && <label className="dialog-line">
        I have permission to include these local or unverified originals in project downloads.
        <input type="checkbox" checked={consent} onChange={e=>confirm(e.target.checked)}/>
      </label>}
      <small>Other restricted or unverified files stay external to backups.</small>
      <div className="pack-form">
        {review ? <>
          <button className="primary" disabled={!!busy} onClick={()=>run('Updating pins',async signal=>{
            if (review.generation!==host.stats().generation) throw Error('Playback changed. Refresh again.')
            await save(review,signal)
            host.clear()
          })}>Accept new revision</button>
          <button className="secondary" disabled={!!busy} onClick={()=>setReview(null)}>Keep saved revision</button>
        </> : <>
          {!!played.length && <button className="primary" disabled={!!busy} onClick={()=>run('Pinning samples',signal=>save(host.snapshot({onlyNew:true}),signal))}>Pin played samples</button>}
          {!!pinned.length && <>
            {consent && <button className="secondary" disabled={!!busy} onClick={()=>run('Saving rights',signal=>save({sampleLocks:structuredClone(locks),bytes:new Map()},signal))}>Save permission</button>}
            <button className="secondary" disabled={!!busy} onClick={refresh}>Refresh pins</button>
            <button className="secondary" disabled={!!busy} onClick={()=>run('Removing pins',()=>{
              update(undefined,[{type:'sampleLocks',targetId:song.id,payload:null}])
              host.clear()
            })}>Remove pins</button>
          </>}
        </>}
      </div>
    </div>}
    {children(pin)}
  </>
}
