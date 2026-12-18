import React, { useEffect, useRef, useState } from 'react'
import { Piano, Play, RotateCcw, Square } from 'lucide-react'
import { Modal } from '../ui'
import { liveContext, releaseAudio, startTransport } from '../liveAudio'
import { processAudio } from '../resample/processAudio'
import { preview } from '../resample/preview'
import { renderedInstrument } from './instrument'
import { prepareSample } from './voice'
import { copyTrim, durationValues, sampleBits, sampleFile } from './transform'
import './stretch.css'

const originalTime = { unit: 'percent', value: '100' }
const timeFields = { percent: 'Duration (%)', seconds: 'Duration (seconds)', beats: 'Fit to beats' }
const display = n => Number.isFinite(n) ? Number(n.toFixed(6)) : ''

export default function Stretch({ instrument: p, buffer, asset, save, close, bpm, volume = .8 }) {
  const [pitch, setPitch] = useState('0')
  const [time, setTime] = useState(originalTime)
  const [phase, setPhase] = useState('')
  const [error, fail] = useState('')
  const active = useRef(), cache = useRef(), progress = useRef()
  const { start, end } = p.trimFrames
  const rate = buffer.sampleRate
  const original = (end - start) / rate
  const timing = durationValues(end - start, rate, bpm, time.unit, time.value === '' ? NaN : Number(time.value))
  const { ratio, frames } = timing
  const semitones = Number(Number(pitch).toFixed(2))
  const bits = sampleBits(frames, buffer.numberOfChannels)
  const busy = phase === 'render' || phase === 'save'
  const unchanged = semitones === 0 && frames === end - start && start === 0 && end === buffer.length
  const issue = pitch === '' || !(semitones >= -12 && semitones <= 12) ? 'Choose a pitch from −12 to +12 semitones.'
    : !(ratio >= .25 && ratio <= 4 && frames > 0) ? 'Choose a duration between 25% and 400% of the trim.'
    : !bits ? 'Shorten the result to fit a 64 MiB WAV.' : ''
  const duration = issue ? 0 : frames / rate
  useEffect(() => () => active.current?.abort(), [])

  function stop() {
    active.current?.abort()
    active.current = null
    setPhase('')
  }
  function change(settings) {
    stop()
    fail('')
    cache.current = null
    if (settings.pitch !== undefined) setPitch(settings.pitch)
    if (settings.time) setTime(settings.time)
  }
  async function run(action) {
    if (busy) return
    stop()
    if (action === phase) return
    fail('')
    const control = new AbortController()
    active.current = control
    const { signal } = control
    const settings = { semitones, ratio }
    try {
      // Unlock playback from the click before the off-thread render.
      const ctx = action === 'save' ? null : liveContext(signal)
      if (ctx) await startTransport(ctx, signal)
      signal.throwIfAborted()
      let voice = p, source = buffer
      if (action !== 'original') {
        if (!cache.current) {
          setPhase('render')
          const output = await processAudio(copyTrim(buffer, p.trimFrames), { type: 'transform', ...settings }, signal)
          signal.throwIfAborted()
          cache.current = output
        }
        const output = cache.current
        if (action === 'save') {
          setPhase('save')
          await save(sampleFile(p.name, output, settings), settings, signal)
          return
        }
        voice = renderedInstrument(p, { id: p.assetId, sampleRate: rate, frames }, p.name, p.slug, p.id)
        source = {
          length: frames, sampleRate: rate, numberOfChannels: output.channels.length,
          getChannelData: i => output.channels[i],
        }
      }
      // Keep reverse, normalization, loop crossfades and trim fades live
      // on both instruments. The derived WAV only bakes in pitch and time.
      const { audio, gain } = prepareSample(ctx, source, voice)
      const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i))
      setPhase(action)
      await preview({ channels, rate }, { start: 0, end: audio.length }, volume * gain, signal, frame => {
        if (progress.current) progress.current.style.width = 100 * frame / audio.length + '%'
      })
    } catch (cause) {
      if (!signal.aborted) fail(cause.message)
    } finally {
      releaseAudio(signal)
      if (active.current === control) stop()
    }
  }

  function audition(action, seconds) {
    const playing = phase === action
    return <div className="stretch-listen">
      <button className="secondary" disabled={busy || (action === 'result' && !!issue)} onClick={() => run(action)}>
        {playing ? <><Square />Stop preview</> : <><Play />Play {action}</>}
      </button>
      <div className="stretch-track" aria-hidden="true">
        <div style={{ width: 100 * seconds / Math.max(original, duration) + '%' }}>
          {playing && <span ref={progress} />}
        </div>
      </div>
      <span>{seconds ? seconds.toFixed(3) + ' s' : '—'}</span>
    </div>
  }
  return <Modal title="Pitch and time" width={558} onClose={() => { stop(); close() }}>
    <div className="stretch">
      <small>{asset.name} · {buffer.numberOfChannels === 2 ? 'Stereo' : 'Mono'} · {rate / 1000} kHz</small>
      <div className="stretch-comparison">
        {audition('original', original)}
        {audition('result', duration)}
      </div>
      <fieldset disabled={busy}>
        <div className="stretch-pitch">
          <label>Pitch (semitones)
            <input aria-label="Pitch (semitones)" type="number" min="-12" max="12" step=".01"
              value={pitch} onChange={e => change({ pitch: e.target.value })} />
          </label>
          <input aria-label="Pitch slider" type="range" min="-12" max="12" step=".1"
            value={semitones} onChange={e => change({ pitch: e.target.value })} />
        </div>
        <div className="stretch-times">
          {Object.entries(timeFields).map(([unit, label]) => <label key={unit}>
            {unit === 'seconds' ? 'Seconds' : label}
            <input type="number" aria-label={label} step="any" min={unit === 'percent' ? 25 : 0}
              max={unit === 'percent' ? 400 : undefined}
              value={unit === time.unit ? time.value : display(timing[unit])}
              onChange={e => change({ time: { unit, value: e.target.value } })} />
          </label>)}
        </div>
        <div className="stretch-presets">
          <small>{display(bpm)} BPM</small>
          {[1, 2, 4, 8].map(beats => {
            const fit = beats * 60 / (bpm * original)
            return <button key={beats} disabled={fit < .25 || fit > 4}
              aria-pressed={display(timing.beats) === beats}
              onClick={() => change({ time: { unit: 'beats', value: String(beats) } })}>
              {beats} {beats === 1 ? 'beat' : 'beats'}
            </button>
          })}
          <button onClick={() => change({ pitch: '0', time: originalTime })}><RotateCcw />Reset</button>
        </div>
      </fieldset>
      <small>Preview plays the trim once. The new instrument uses a separate {bits ? bits + '-bit ' : ''}WAV
        and keeps the original root note.</small>
      {busy && <small role="status">{phase === 'render' ? 'Rendering the trim…' : 'Saving instrument…'}</small>}
      {(issue || error) && <p className="failure" role="alert">{issue || error}</p>}
      <footer>
        <button className="secondary" onClick={() => { stop(); close() }}>Cancel</button>
        <button className="primary" disabled={busy || unchanged || !!issue} onClick={() => run('save')}>
          <Piano />Create instrument
        </button>
      </footer>
    </div>
  </Modal>
}
