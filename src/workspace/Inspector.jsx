import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Activity, AudioLines, Cable, ChevronRight, Layers, Link2, PanelRightClose, SlidersVertical, VolumeX, X } from 'lucide-react'
import { mixPeak } from '../engine'
import { baseName, cleanName } from '../project'
import { IconButton, Range } from '../ui'
import { PatternIcon } from '../visual/CodePreview'
import { musicalKeys, musicalTags, playbackTags } from '../musicTags'
import './inspector.css'

function Meter({ id, playing }) {
  const ref = useRef(null)
  useEffect(() => {
    function draw() {
      const db = playing ? 20 * Math.log10(mixPeak(id)) : -Infinity
      const node = ref.current
      node.style.setProperty('--level', Math.min(100,Math.max(0,100 + db * 100 / 48)) + '%')
      node.lastElementChild.textContent = db > -90 ? db.toFixed(1) + ' dB' : '−∞ dB'
    }
    draw()
    if (!playing) return
    const interval = setInterval(draw, 66)
    return () => clearInterval(interval)
  }, [id, playing])
  return <div ref={ref} className="signal-readout" data-tip="Peak level in dBFS. The red end of the meter indicates clipping risk."><i/><code /></div>
}

function Channel({ track, playing, change }) {
  const level = (name, field, caption, tip) => <label data-tip={tip}>
    <span>{name}<code>{caption}</code></span>
    <Range title={'Channel ' + name.toLowerCase()} value={track[field] ?? 0} min={field === 'pan' ? -1 : 0}
      onChange={v => change({ [field]:v })} />
  </label>
  const pan = Math.round(100 * track.pan)
  return <section className="channel-detail">
    <h4>Channel</h4>
    <div className="channel-ident">
      <strong data-tip={track.name}>{baseName(track.name)}</strong>
      <button aria-label="Channel mute" aria-pressed={track.muted} data-tip="Silence this channel without removing the pattern or its clips."
        onClick={() => change({ muted:!track.muted, solo:false })}>M</button>
      <button aria-label="Channel solo" aria-pressed={track.solo} data-tip="Hear only soloed channels. Click again to return to the mix."
        onClick={() => change({ solo:!track.solo, muted:false })}>S</button>
    </div>
    <Meter id={track.id} playing={playing} />
    {level('Volume', 'volume', track.volume ? (20 * Math.log10(track.volume)).toFixed(1) + ' dB' : '−∞ dB', 'Adjust this channel in the live mix and in exported audio.')}
    {level('Pan', 'pan', pan ? Math.abs(pan) + (pan < 0 ? ' L' : ' R') : 'Center', 'Move the channel left or right in the stereo field.')}
    {level('Reverb send', 'reverbSend', Math.round((track.reverbSend ?? 0) * 100) + '%', 'Send a copy of this channel to the shared reverb.')}
    {level('Delay send', 'delaySend', Math.round((track.delaySend ?? 0) * 100) + '%', 'Feed the shared echo while keeping the direct signal.')}
  </section>
}

function TrackDetails({ project, track, apply, change }) {
  const [error, setError] = useState('')
  const clips = project.clips.filter(c => c.trackId === track.id)
  const trim = track.trim ?? 0
  function rename(input) {
    try {
      const name = cleanName(input.value)
      input.value = name
      setError('')
      if (name !== track.name) apply({ type:'rename', targetId:track.id, payload:{ name } })
    } catch (e) {
      setError(e.message)
    }
  }
  const effects = track.compressFirst ? ['Comp', 'EQ'] : ['EQ', 'Comp']
  return <>
    <section className="inspector-track">
      <div className="source-ident">
        <SlidersVertical/>
        <div><strong data-tip={track.name}>{baseName(track.name) || track.name}</strong>
          <small>{clips.length} {clips.length === 1 ? 'clip' : 'clips'} in Arrange{clips.some(c => c.frozenPrint) && ' · Frozen'}</small>
        </div>
      </div>
      <label>Track name
        <input key={track.name} defaultValue={track.name} maxLength={72} aria-invalid={!!error}
          onBlur={e => rename(e.currentTarget)} onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.value = track.name }
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
          }}/>
      </label>
      {error && <p role="alert">{error}</p>}
    </section>
    <section className="inspector-track">
      <h4>Signal path</h4>
      <div className="inspector-chain">
        <span>Input</span>
        {effects.map(effect => <React.Fragment key={effect}>
          <ChevronRight size={12}/><span data-active={!!(effect === 'EQ' ? track.eqGain : track.compression)}>{effect}</span>
        </React.Fragment>)}
        <ChevronRight size={12}/><span>Fader</span>
      </div>
      <label>Output
        <select aria-label="Track output" value={track.outputId}
          onChange={e => apply({ type:'route', targetId:track.id, payload:{ outputId:e.target.value } })}>
          <option value="master">Master</option>
          {project.buses.map(bus => <option key={bus.id} value={bus.id}>{bus.name}</option>)}
        </select>
      </label>
      <label>Pre-fader trim <code>{trim.toFixed(1)} dB</code>
        <Range title="Track input trim" min={-24} max={24} step={.5} value={trim}
          onChange={v => change(track,{ trim:v })} onDoubleClick={() => change(track,{ trim:0 })}/>
      </label>
    </section>
  </>
}

function TrackActions({ showDock }) {
  return <div className="inspector-actions">
    <button aria-label="Open track devices" onClick={() => showDock('Devices')}><SlidersVertical/>Devices</button>
    <button aria-label="Open track automation" onClick={() => showDock('Automation')}><Activity/>Automation</button>
    <button aria-label="Open audio takes" onClick={() => showDock('Takes')}><Layers/>Takes</button>
  </div>
}

export default function Inspector({ project, view, selected, playing, bpm, grid, position, referenceKey, targetTrack, showDock, mixing, apply,
  setSettingsHost, desktop, setReferenceKey, change, openFile, openCanvas, openTool, mix, close, splitter }) {
  const clip = view === 'timeline' && project.clips.find(c => c.id === selected)
  const pattern = project.patterns.find(p => p.id === (view === 'timeline' ? clip?.patternId : project.active))
  const asset = clip?.assetId && project.assets.find(a => a.id === clip.assetId)
  const source = asset || pattern
  const trackId = view === 'timeline' || mixing ? targetTrack ?? clip?.trackId ?? selected : pattern?.homeTrackId
  const track = project.tracks.find(t => t.id === trackId)
  const [inspectTrack, setInspectTrack] = useState(!!mixing)
  const trackMode = track && (!source || inspectTrack)
  const scroll = useRef(null)
  useLayoutEffect(() => {
    setInspectTrack(!!mixing)
    scroll.current.scrollTop = 0
  }, [project.id, view, selected, source?.id, mixing])
  function switchTo(trackMode) {
    setInspectTrack(trackMode)
    scroll.current.scrollTop = 0
  }
  const copies = source && project.clips.filter(c => (asset ? c.assetId : c.patternId) === source.id).length
  const tags = musicalTags(asset)
  const rate = clip?.region?.playbackRate
  const tick = clip?.start ?? position
  return <section className="studio-inspector" aria-label="Selection inspector" style={{ '--channel':track?.color || 'var(--accent)' }}>
    {splitter}
    <header><PanelRightClose size={15}/>Inspector<IconButton title="Close inspector" onClick={close}><X/></IconButton></header>
    {track && <div className="inspector-tabs" role="group" aria-label="Inspect selection">
      <button aria-label={view === 'timeline' ? 'Inspect clip' : 'Inspect pattern'} disabled={!source}
        aria-pressed={!trackMode} onClick={() => switchTo(false)}>{view === 'timeline' ? 'Clip' : 'Pattern'}</button>
      <button aria-label="Inspect track" aria-pressed={!!trackMode} onClick={() => switchTo(true)}>Track</button>
    </div>}
    <div className="inspector-scroll" ref={scroll}>
      {trackMode ? <TrackDetails key={track.id} {...{ project, track, apply, change }}/> : source ? <section>
        <div className="source-ident">
          {asset ? <AudioLines/> : pattern.modular ? <Cable/> : <PatternIcon kind={pattern.kind}/>}
          <div><strong data-tip={source.name}>{baseName(source.name) || source.name}</strong>
            <small>{asset ? 'Recording' : pattern.kind === 'notes' ? 'Piano roll' : pattern.kind === 'drums' ? 'Drum grid' : pattern.modular ? 'Node graph' : 'Strudel'}
              {track && ' · ' + baseName(track.name)}</small></div>
        </div>
        <p className="inspector-link" data-tip={asset ? 'Placements use the same recording. Trims, loops and speed are local to each clip.'
          : 'Source edits update all linked clips. Make a clip independent to edit just one.'}>
          <Link2 size={13}/>{copies > 1 ? 'Linked source · ' + copies + ' clips' : copies ? '1 placement' : 'No placements'}
        </p>
        {clip?.muted && <p className="inspector-muted"><VolumeX size={13}/>Clip muted</p>}
        {asset && <p>{(asset.frames / asset.sampleRate).toFixed(2)} s · {asset.sampleRate / 1000} kHz</p>}
        {asset && <p>Source · {tags.bpm ? tags.bpm + ' BPM' : 'BPM unknown'} · {tags.key || 'Key unknown'}</p>}
        {rate && rate !== 1 && (tags.bpm || tags.key) &&
          <p data-tip="Calculated from source tags and playback speed. The original sample is unchanged.">Heard · {playbackTags(asset, rate)}</p>}
        {clip && <p className="inspector-timing">{asset && 'Project · '}{+(grid.bpm(tick)).toFixed(2)} BPM {referenceKey && '· ' + referenceKey} · Bar {grid.position(tick).bar} · {(grid.seconds(tick + clip.length) - grid.seconds(tick)).toFixed(2)} s</p>}
        {clip && desktop && <button className="secondary" aria-label="Open clip editor"
          onClick={() => pattern?.kind === 'code' ? openFile(pattern.id) : showDock('Clip')}>
          {asset ? <AudioLines/> : <PatternIcon kind={pattern.kind}/>}Open editor</button>}
        {clip && pattern && !desktop && <button className="secondary" onClick={() => openFile(pattern.id)}>Open pattern editor</button>}
        {pattern?.kind === 'code' && <button className="secondary" onClick={() => openCanvas(pattern.id,true)}
          title="View the selected Strudel pattern as a graph"><Cable/>{pattern.modular?'Edit graph':'View in Nodes'}</button>}
        {asset && <button className="secondary" onClick={() => openTool('library')}>Manage sample tags</button>}
      </section> : <section><h4>Arrangement</h4><strong>{project.name}</strong>
        <p>{project.tracks.length} tracks · {project.clips.length} clips</p>
        <p>Select a clip to see its source, timing and channel.</p></section>}
      {/* Keep the timeline portal mounted when switching to the Track tab. */}
      {desktop && <div ref={setSettingsHost} className="placement-host" hidden={!!trackMode}/>}
      {trackMode && <TrackActions showDock={showDock}/>}
      {track && <Channel track={track} playing={playing} change={fields => change(track,fields)} />}
      {track && !trackMode && <TrackActions showDock={showDock}/>}
      <section className="project-detail">
        <h4>Project</h4>
        {trackMode && <><strong>{project.name}</strong><p>{project.tracks.length} tracks · {project.clips.length} clips</p></>}
        <p>{+(grid?.bpm(tick) ?? bpm).toFixed(2)} BPM {grid && '· ' + grid.meter(tick).numerator + '/' + grid.meter(tick).denominator}</p>
        <label data-tip="A reference for writing and sample selection on this browser. This does not transpose notes or audio.">Reference key
          <select value={referenceKey} onChange={e => setReferenceKey(e.target.value)}>
            <option value="">Unset</option>
            {musicalKeys.map(k => <option key={k}>{k}</option>)}
          </select>
        </label>
      </section>
    </div>
    <div className="inspector-output">
      <button onClick={mix} data-tip="Open the full mixer to edit routing, effects and automation."><SlidersVertical/>Master out</button>
      <Meter id="master" playing={playing}/>
    </div>
  </section>
}
