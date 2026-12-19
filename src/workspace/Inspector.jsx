import React, { useEffect, useRef } from 'react'
import { AudioLines, Cable, FileCode2, Link2, Music2, PanelRightClose, SlidersVertical, X } from 'lucide-react'
import { mixPeak } from '../engine'
import { baseName } from '../project'
import { IconButton, Range } from '../ui'
import { musicalKeys, musicalTags, playbackTags } from '../musicTags'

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

export default function Inspector({ project, view, selected, playing, bpm, grid, position, referenceKey,
  setSettingsHost, desktop, setReferenceKey, change, openFile, openCanvas, openTool, mix, close, splitter }) {
  const clip = view === 'timeline' && project.clips.find(c => c.id === selected)
  const pattern = project.patterns.find(p => p.id === (view === 'timeline' ? clip?.patternId : project.active))
  const asset = clip?.assetId && project.assets.find(a => a.id === clip.assetId)
  const source = asset || pattern
  const track = project.tracks.find(t => t.id === (clip?.trackId ?? pattern?.homeTrackId))
  const copies = source && project.clips.filter(c => (asset ? c.assetId : c.patternId) === source.id).length
  const tags = musicalTags(asset)
  const rate = clip?.region?.playbackRate
  const tick = clip?.start ?? position
  return <section className="studio-inspector" aria-label="Selection inspector" style={{ '--channel':track?.color || 'var(--accent)' }}>
    {splitter}
    <header><PanelRightClose size={15}/>Inspector<IconButton title="Close inspector" onClick={close}><X/></IconButton></header>
    <div className="inspector-scroll">
      {source ? <section>
        <h4>{asset ? 'Recording' : clip ? 'Pattern clip' : 'Pattern'}</h4>
        <div className="source-ident">
          {asset ? <AudioLines/> : pattern.kind === 'code' ? <FileCode2/> : <Music2/>}
          <div><strong data-tip={source.name}>{baseName(source.name) || source.name}</strong>
            <small>{asset ? (asset.frames / asset.sampleRate).toFixed(2) + ' s · ' + asset.sampleRate / 1000 + ' kHz'
              : pattern.kind === 'notes' ? 'Piano roll' : pattern.kind === 'drums' ? 'Drum grid' : pattern.modular ? 'Node graph' : 'Strudel'}</small></div>
        </div>
        {asset && <p>{tags.bpm ? tags.bpm + ' BPM' : 'BPM unknown'} · {tags.key || 'Key unknown'}</p>}
        {rate && rate !== 1 && (tags.bpm || tags.key) &&
          <p data-tip="Calculated from source tags and playback speed. The original sample is unchanged.">Heard · {playbackTags(asset, rate)}</p>}
        <p data-tip="Editing a pattern changes every linked placement. Make a clip independent before editing just one.">
          <Link2 size={13}/>{copies ? copies + (copies === 1 ? ' placement' : ' linked placements') : 'No placements'}
        </p>
        {clip && <p>{+(grid.bpm(tick)).toFixed(2)} BPM {referenceKey && '· ' + referenceKey} · Bar {grid.position(tick).bar} · {(grid.seconds(tick + clip.length) - grid.seconds(tick)).toFixed(2)} s</p>}
        {clip && pattern && !desktop && <button className="secondary" onClick={() => openFile(pattern.id)}>Open pattern editor</button>}
        {pattern?.modular && <button className="secondary" onClick={() => openCanvas(pattern.id)}><Cable/>Edit graph</button>}
        {asset && <button className="secondary" onClick={() => openTool('library')}>Manage sample tags</button>}
      </section> : <section><h4>Arrangement</h4><strong>{project.name}</strong>
        <p>{project.tracks.length} tracks · {project.clips.length} clips</p>
        <p>Select a clip to see its source, timing and channel.</p></section>}
      {desktop && <div ref={setSettingsHost} className="placement-host"/>}
      {track && <Channel track={track} playing={playing} change={fields => change(track,fields)} />}
      <section className="project-detail">
        <h4>Project</h4>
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
