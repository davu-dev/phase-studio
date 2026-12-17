import React, { useState } from 'react'
import { Eraser, Plus, Trash2, Volume2 } from 'lucide-react'
import { drumNames } from '../synthDrums'
import { ticksPerCycle as bar } from '../studio/time'
import { drumLanes } from './phraseEdits'
import { audition, Audition, Choice, Grid, NumberBox } from './EditorTools'

const drums = {
  bd: 'Kick', sd: 'Snare', hh: 'Hi-hat', oh: 'Open hat', cp: 'Clap', rim: 'Rim',
  lt: 'Low tom', mt: 'Mid tom', ht: 'High tom', cb: 'Cowbell', rd: 'Ride', cr: 'Crash',
  perc: 'Perc', shaker: 'Shaker', click: 'Click',
}

export default function DrumGrid({ phrase, clock, save, project: { patches }, selection: selected = -1, select }) {
  const { steps = 16, swing = 0, events, length } = phrase
  const { start } = clock
  const [erase, setErase] = useState(false)
  const lanes = drumLanes(phrase)
  const labels = new Map([...Object.entries(drums), ...patches.map(p => [p.slug, p.name])])
  const sounds = new Set([...Object.keys(drumNames), ...patches.map(p => p.slug).filter(s => /^[a-z]/.test(s))])
  const unused = [...sounds].filter(sound => !lanes.includes(sound))
  const step = bar / steps
  const cells = new Map()
  const here = e => e && e.tick >= start && e.tick < start + bar
  const hit = here(events[selected]) ? events[selected] : null
  const active = hit && Math.floor((hit.tick - start) / step)
  events.forEach((e, i) => {
    if (!here(e)) return
    const key = e.sound + ':' + Math.floor((e.tick - start) / step)
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(i)
  })
  function remove(index) {
    if (save({ ...phrase, events: events.filter((_, i) => index !== i) })) select(-1)
  }
  function edit(change) {
    save({ ...phrase, events: events.map((e, i) => i === selected ? { ...e, ...change } : e) })
  }
  function replace(before, sound) {
    if (save({ ...phrase, kit: lanes.map(s => s === before ? sound : s),
      events: events.map(e => e.sound === before ? { ...e, sound } : e) })) audition({ sound }, patches)
  }
  function tap(sound, tick, indexes, index) {
    if (index == null) {
      if (erase) return
      const event = { tick, duration: Math.min(step, length - tick), sound, velocity: 0.8 }
      if (save({ ...phrase, events: [...events, event] })) {
        select(events.length)
        audition(event, patches)
      }
    } else if (erase || (selected === index && indexes.length === 1)) remove(index)
    else {
      const next = indexes[(indexes.indexOf(selected) + 1) % indexes.length]
      select(next)
      audition(events[next], patches)
    }
  }
  function navigate(e, lane, step, index) {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'ArrowLeft') step--
    else if (e.key === 'ArrowRight') step++
    else if (e.key === 'ArrowUp') lane--
    else if (e.key === 'ArrowDown') lane++
    else if (['Backspace', 'Delete'].includes(e.key) && index != null) remove(index)
    else return
    e.preventDefault()
    const rows = e.currentTarget.closest('.music-grid').querySelectorAll('.kit-pads')
    rows[lane]?.children[step]?.focus()
  }
  return <>
    <div className="grid-tools">
      <Choice label="Steps" value={steps} options={[16, 32, 64]} change={value => save({ ...phrase, steps: +value })} />
      <NumberBox label="Swing %" value={+(swing * 100).toFixed(2)} max={75} change={v => save({ ...phrase, swing: v / 100 })} />
      <button aria-label="Erase hits" title="Erase hits" aria-pressed={erase} onClick={() => setErase(!erase)}><Eraser />Erase</button>
      <button disabled={!unused.length} onClick={() => save({ ...phrase, kit: [...lanes, unused[0]] })}><Plus />Lane</button>
      <span className="grid-hint">Tap a step to add or select · Tap again to remove</span>
    </div>
    <Grid clock={clock} steps={steps} title="Kit" className="kit-scroll" width={40}>
      {lanes.map((sound, row) =>
        <div key={row} className="kit-row">
          <div className="kit-name">
            <Audition label={sound} event={{ sound }} patches={patches}><Volume2 /></Audition>
            <Choice name={'Lane ' + (row + 1) + ' sound'} value={sound} change={s => replace(sound, s)}
              options={[sound, ...unused].map(s => [s, labels.get(s) ?? s])} />
          </div>
          <div className="kit-pads">
            {Array.from({ length: steps }, (_, i) => {
              const tick = start + i * step
              const indexes = cells.get(sound + ':' + i) ?? []
              const index = indexes.includes(selected) ? selected : indexes[0]
              const e = events[index]
              const offset = e && e.tick - tick
              return <button key={i} aria-label={sound + ' step ' + (i + 1)} aria-pressed={!!e}
                disabled={tick >= length} title={e ? sound + ' · tick ' + e.tick + ' · ' + Math.round(e.velocity * 100) + '%'
                  : sound + ' · step ' + (i + 1)}
                className={[(i % (steps/4) === 0 ? 'beat' : ''), index === selected ? 'chosen' : '',
                  e?.chance === 0 ? 'skipped' : '', e?.velocity >= 0.9 ? 'accent' : ''].join(' ')}
                style={{ '--velocity': e?.velocity ?? 0 }}
                onKeyDown={e => navigate(e, row, i, index)}
                onClick={() => tap(sound, tick, indexes, index)}>
                {e && <><i />{indexes.length > 1 ? indexes.indexOf(index) + 1 + '/' + indexes.length
                  : e.chance === 0 ? '×' : e.rolls > 1 ? '×' + e.rolls : e.chance < 1 ? '?' : ''}
                {!!offset && <b style={{ left: offset / step * 100 + '%' }} />}</>}
              </button>
            })}
          </div>
        </div>)}
    </Grid>
    <div className="grid-tools grid-inspector">
      {hit ? <>
        <strong>{hit.sound} · {active + 1}</strong>
        <NumberBox label="Velocity %" max={100} value={+(hit.velocity * 100).toFixed(2)} change={v => edit({ velocity: v / 100 })} />
        <NumberBox label="Chance %" max={100} value={+((hit.chance ?? 1) * 100).toFixed(2)} change={v => edit({ chance: v / 100 })} />
        <Choice label="Rolls" value={hit.rolls ?? 1} options={[1, 2, 3, 4, 5, 6, 7, 8]} change={v => edit({ rolls: +v })} />
        <NumberBox label="Tick" name="Hit tick" min={start} max={Math.min(start + bar - 1, length - hit.duration)}
          value={hit.tick} change={tick => edit({ tick })} />
        <button onClick={() => remove(selected)}><Trash2 />Delete hit</button>
      </> : <span>Tap a pad to add or select a hit. Tap again to delete. Use the speaker to audition a lane.</span>}
    </div>
  </>
}
