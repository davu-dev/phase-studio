import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Circle, Layers, Minus, Pencil, Play, Plus, Save, Square, Trash2 } from 'lucide-react'
import { getTick, playSong, stop } from '../engine.js'
import { baseName, cleanName, uid, unique } from '../project.js'
import { PatternIcon } from '../visual/CodePreview.jsx'
import { IconButton, Modal } from '../ui.jsx'
import { gridFor } from '../studio/conductor.js'
import { applyBatch } from '../studio/edits.js'
import { checkBackupLimits } from '../studio/song.js'
import { appendTick, scenePerformance, sectionScenes } from './scenes.js'
import './scenes.css'

function location(grid,tick) {
  const {bar,beat} = grid.position(tick)
  return 'Bar ' + bar + ' · Beat ' + beat
}

function SceneEditor({ song, scene, focusTrack, save, cancel }) {
  const [name,rename] = useState(scene.name)
  const [slots,setSlots] = useState(scene.slots)
  const grid = gridFor(song)
  const labels = new Map([...song.patterns,...song.assets].map(p=>[p.id,p.name]))
  const clips = song.clips.filter(c=>!c.frozenPrint && c.beforeFreeze == null)
  function choose(trackId,value) {
    const next = slots.filter(slot=>slot.trackId!==trackId)
    if (value) next.push(value.startsWith('p:') ?
      {trackId,patternId:value.slice(2)} : {trackId,clipId:value.slice(2)})
    setSlots(next)
  }
  return <form onSubmit={e=>{e.preventDefault(); save({...scene,name,slots})}}>
    <label className="dialog-line">Scene name
      <input autoFocus={!focusTrack} required maxLength={72} value={name} onChange={e=>rename(e.target.value)} />
    </label>
    <p>Choose a pattern or clip for each track. Each launch restarts the selected sources together.</p>
    <div className="scene-slots">
      {song.tracks.map(track=>{
        const slot = slots.find(s=>s.trackId===track.id)
        const value = slot ? (slot.clipId ? 'c:'+slot.clipId : 'p:'+slot.patternId) : ''
        const choices = clips.filter(c=>c.trackId===track.id || c.id===slot?.clipId)
        return <label className="dialog-line" key={track.id}>
          <span style={{borderColor:track.color}}>{track.name}{track.muted && ' · Muted'}</span>
          <select autoFocus={focusTrack===track.id} aria-label={'Source for ' + track.name} value={value} onChange={e=>choose(track.id,e.target.value)}>
            <option value="">Silence</option>
            {!!choices.length && <optgroup label="Clips on this track">
              {choices.map((c,i)=><option key={c.id} value={'c:'+c.id}>
                {i+1} · {labels.get(c.patternId ?? c.assetId)} · {location(grid,c.start)}
              </option>)}
            </optgroup>}
            {!!song.patterns.length && <optgroup label="Patterns">
              {song.patterns.map(p=><option key={p.id} value={'p:'+p.id}>{p.name}</option>)}
            </optgroup>}
          </select>
        </label>
      })}
    </div>
    <footer>
      <button type="button" className="secondary" onClick={cancel}>Cancel</button>
      <button className="primary" disabled={!slots.length}>Save scene</button>
    </footer>
  </form>
}

function SceneMatrix({ song, columns, presets, active, queued, busy, locked, launch, edit, remove }) {
  const sources = useMemo(() => {
    const byId = new Map([...song.patterns, ...song.assets].map(p => [p.id, p]))
    for (const clip of song.clips) byId.set(clip.id, byId.get(clip.patternId ?? clip.assetId))
    return columns.map(scene => new Map(scene.slots.map(slot =>
      [slot.trackId, byId.get(slot.clipId ?? slot.patternId)])))
  }, [song.patterns, song.assets, song.clips, columns])
  return <div className="scene-list">
    <table className="scene-matrix" aria-label="Launch grid"
      style={{ minWidth:'calc(var(--scene-rail) + ' + (columns.length * 122 + 6) + 'px)' }}>
      <thead><tr>
        <th scope="col"><Layers/>Track / Scene</th>
        {columns.map(scene => <th key={scene.id} scope="col">
          <button className="scene-launch" disabled={locked} aria-label={'Launch ' + scene.name}
            aria-pressed={active === scene.id} data-queued={queued === scene.id} onClick={() => launch(scene.id)}>
            <Play fill="currentColor"/><span title={scene.name}>{scene.name}</span>
            <small>{queued === scene.id ? 'Queued' : active === scene.id ? 'Playing' :
              presets.includes(scene) ? 'Section' : scene.slots.length + (scene.slots.length === 1 ? ' track' : ' tracks')}</small>
          </button>
        </th>)}
      </tr></thead>
      <tbody>{song.tracks.map(track => <tr key={track.id} style={{ '--scene-color':track.color }}>
        <th scope="row"><span title={track.name}>{baseName(track.name) || track.name}</span>
          {track.muted && <small>Muted</small>}</th>
        {columns.map((scene, i) => {
          const source = sources[i].get(track.id)
          const name = source ? baseName(source.name) || source.name : 'Silence'
          return <td key={scene.id}>
            <button className="scene-cell" disabled={busy} data-empty={!source}
              data-playing={active === scene.id && !!source && !track.muted}
              aria-label={'Edit ' + track.name + ' in ' + scene.name + ' · ' + name}
              title={name + ' · ' + scene.name} onClick={() => edit(scene, track.id)}>
              {!source ? <Minus/> : <>{source.format ? <AudioLines/> : <PatternIcon kind={source.kind}/>}<span>{name}</span></>}
            </button>
          </td>
        })}
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">Scene actions</th>
        {columns.map(scene => <td key={scene.id}>
          {presets.includes(scene) ? <button className="save-section" aria-label={'Save ' + scene.name + ' as scene'}
            disabled={busy} onClick={() => edit(scene)}><Save/>Save as scene</button> : <>
            <IconButton title={'Edit '+scene.name} disabled={busy} onClick={() => edit(scene)}><Pencil /></IconButton>
            <IconButton title={'Delete '+scene.name} disabled={busy} onClick={() => remove(scene)}><Trash2 /></IconButton>
          </>}
        </td>)}
      </tr></tfoot>
    </table>
  </div>
}

export default function SceneLauncher({ song, position, sampleHost, readAsset, update, close, placed }) {
  const {scenes = []} = song
  const presets = useMemo(() => sectionScenes(song), [song.clips, song.markers, song.scenes])
  const columns = useMemo(() => [...(song.scenes ?? []), ...presets], [song.scenes, presets])
  const grid = gridFor(song)
  const [editing,edit] = useState(null)
  const [unit,setUnit] = useState(!scenes.length && presets.length ? '4 bars' : 'bar')
  const [append,setAppend] = useState(true)
  const [record,arm] = useState(false)
  const [running,run] = useState(false)
  const [loading,load] = useState(false)
  const [status,setStatus] = useState({})
  const [take,review] = useState(null)
  const [error,fail] = useState('')
  const session = useRef(null)
  const start = append ? appendTick(song) : unit !== 'beat' ?
    grid.tick(grid.position(position).bar) : position - grid.position(position).subtick
  const busy = loading || running || !!take

  useEffect(()=>()=>{session.current?.control.abort()},[])
  useEffect(()=>{
    if (!running) return
    function refresh() {
      if (!session.current) return
      const tick = getTick()
      setStatus({...session.current.performance.status(tick),tick})
    }
    refresh()
    const timer = setInterval(refresh,50)
    return ()=>clearInterval(timer)
  },[running])

  function commit(edits) {
    checkBackupLimits(applyBatch(song,{projectId:song.id,revision:song.revision,edits}))
    update(undefined,edits)
  }
  function store(scene,remove=false) {
    try {
      const next = scenes.filter(s=>s.id!==scene.id)
      if (!remove) {
        const name = cleanName(scene.name)
        if (next.some(s=>s.name.toLowerCase()===name.toLowerCase())) throw Error('Choose a unique scene name.')
        const index = scenes.findIndex(s=>s.id===scene.id)
        next.splice(index < 0 ? next.length : index,0,{...scene,name})
      }
      commit([{type:'scenes',targetId:song.id,payload:{scenes:next}}])
      edit(null)
      fail('')
    } catch (e) { fail(e.message) }
  }
  function editColumn(scene, focusTrack) {
    fail('')
    edit({ scene:presets.includes(scene) ? { ...scene, id:uid() } : scene, focusTrack })
  }
  function create() {
    const slots = []
    for (const track of song.tracks) {
      if (track.muted) continue
      const clip = song.clips.find(c=>c.trackId===track.id && !c.muted && !c.frozenPrint &&
        c.start<=position && position<c.start+c.length)
      const pattern = song.patterns.find(p=>p.homeTrackId===track.id &&
        (p.kind==='code' ? p.source.trim() : p.phrase.events.length))
      if (clip) slots.push({trackId:track.id,clipId:clip.id})
      else if (pattern) slots.push({trackId:track.id,patternId:pattern.id})
    }
    fail('')
    editColumn({id:uid(),name:unique('Scene '+(scenes.length+1),columns),slots})
  }
  function finish() {
    const current = session.current
    const tick = getTick()
    session.current = null
    current?.control.abort()
    run(false)
    load(false)
    setStatus({})
    if (running && record && current) {
      try {
        const edits = current.performance.capture(tick,uid)
        if (edits.length) review(edits)
      } catch (e) { fail(e.message) }
    }
  }
  async function launch(id) {
    if (running) return session.current.performance.queue(id)
    if (session.current) return
    fail('')
    load(true)
    const control = new AbortController()
    function interrupted(e) {
      if (session.current?.control !== control) return
      session.current = null
      run(false)
      load(false)
      setStatus({})
      fail(e.message)
    }
    try {
      const performance = scenePerformance({ ...song, mode:'arrange', scenes:columns },id,unit,start)
      session.current = {performance,control}
      stop()
      await playSong(performance.song,{sampleHost,readAsset,signal:control.signal,from:start,loop:null,
        scenes:performance,onError:interrupted,onWarning:e=>fail(e.message)})
      if (!control.signal.aborted) { load(false); run(true) }
    } catch (e) {
      if (!control.signal.aborted) { fail(e.message); load(false); session.current = null }
    }
  }
  function keep() {
    try {
      commit(song.mode === 'arrange' ? take : [{ type:'mode', targetId:song.id, payload:{ mode:'arrange' } }, ...take])
      placed(start,take.length)
    } catch (e) { fail(e.message) }
  }
  function dismiss() {
    if (editing) { edit(null); fail(''); return }
    if (running || loading) { finish(); return }
    if (take) return fail('Keep or discard this take before closing.')
    close()
  }

  return <Modal title="Scene launcher" width={editing ? 600 : 880} onClose={dismiss}>
    {editing ? <SceneEditor song={song} {...editing} save={store} cancel={dismiss} /> : <>
      <div className="scene-settings">
        <label>Launch and loop
          <select aria-label="Launch and loop" value={unit} disabled={busy} onChange={e=>setUnit(e.target.value)}>
            <option value="beat">Every beat</option><option value="bar">Every bar</option>
            {[2,4,8].map(n=><option key={n} value={n+' bars'}>Every {n} bars</option>)}
          </select>
        </label>
        <label>Start
          <select aria-label="Scene start" value={append?'end':'cursor'} disabled={busy} onChange={e=>setAppend(e.target.value==='end')}>
            <option value="end">After last clip</option><option value="cursor">At playhead</option>
          </select>
        </label>
        <button className="secondary scene-arm" disabled={busy} aria-pressed={record} onClick={()=>arm(!record)}>
          <Circle fill={record?'currentColor':'none'} /> Record to Arrange
        </button>
      </div>
      <div className="scene-clock" role="status">
        <strong>{location(grid,status.tick ?? start)}</strong>
        <span>{loading ? 'Preparing audio…' : running ?
          (status.queued ? 'Queued for ' + location(grid,status.at) : record ? 'Recording' : 'Playing') :
          take ? 'Take ready' : record ? 'Armed' : 'Preview'}</span>
      </div>
      {!song.tracks.length ? <p>Add a pattern or place a recording in Arrange to create your first scene.</p> :
        !columns.length && <p>Build your first scene from clips at the playhead or choose patterns. Launch a scene to start the clock, then choose another to queue it.</p>}
      {!!columns.length && <SceneMatrix {...{song, columns, presets, busy, launch}} active={status.active}
        queued={status.queued} locked={loading || !!take} edit={editColumn} remove={scene => store(scene,true)} />}
      {!!presets.length && !take && <p className="section-hint">Sections restart the clips at each marker. Choose a cell to edit its source. Save a scene to keep the links.</p>}
      {take ? <>
        <p>{take.length} editable clips, including the final {unit}. The clips follow their source patterns, so random notes can change on replay.</p>
        <footer>
          <button className="secondary" onClick={()=>{review(null); fail('')}}>Discard take</button>
          <button className="primary" onClick={keep}>Keep in Arrange</button>
        </footer>
      </> : <>
        {record && <p>Each launch records a full loop. {append ? 'Existing clips stay in place.' : 'New clips can overlap existing clips.'}</p>}
        <footer>
          <button className="secondary" onClick={create} disabled={busy || !song.tracks.length}><Plus /> New scene</button>
          {busy && <button className="primary" onClick={finish}><Square fill="currentColor" /> Stop scenes</button>}
        </footer>
      </>}
    </>}
    {error && <p role="alert" className="failure">{error}</p>}
  </Modal>
}
