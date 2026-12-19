import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react'
import { createPortal } from 'react-dom'

const stops = [
  ['Playback', '.transport', 'Hear your project', 'Press Play to listen. After editing a running pattern, choose Update to hear the change. Stop ends playback. The volume control affects your speakers only.'],
  ['Workspace', '.playback-mode', 'Choose how to play', 'Live plays unmuted patterns together. Arrange follows clips on a timeline. Switching playback modes stops the transport. Editor opens the source without switching modes.'],
  ['Browser', '.tree, .toggle-tree', 'Find a pattern or sound', 'Open patterns from the project browser. Preview a sound with its waveform or choose its name to edit it. New pattern offers code, piano roll, drums and nodes.'],
  ['Sound design', '.lab-link', 'Shape an instrument', 'Sound Lab lets you layer oscillators, shape filters and play notes. Use Samples to import a recording, label its tempo and key, or turn it into an instrument.'],
  ['Composition', '.graph-link', 'Build with nodes', 'Draw notes on the pads, connect effects and audition the graph. Choose Arrange to place it at the playhead. Select a Strudel clip or file to view its code as nodes. Gallery keeps sketches in your project.'],
  ['Editing', '.inspector-toggle, .focus-workspace', 'Give an edit more room', 'Select a clip to see timing and channel controls. Use the piano roll or drum grid below to edit linked clips together. Drag a divider to resize, or use Focus and press Escape to restore.'],
  ['Performance', '.capture-menu', 'Keep a performance', 'In Live, capture pattern and mixer changes as you play. After playback, Capture selection turns recent notes into a muted, editable copy. In Arrange, record audio and compare passes in Takes.'],
  ['Save and share', '.export', 'Keep a portable backup', 'Phase saves projects in this browser. Use Export → Project backup to take your work and recordings with you. Find this tour again from the compass or Quick actions.'],
]

export function firstVisit() {
  try {
    return !location.hash.startsWith('#phase=') && !localStorage.getItem('phase.tour') && !localStorage.getItem('phase.prefs')
  } catch { return false }
}
export function Walkthrough({ step, setStep, paused }) {
  const card = useRef(null)
  const target = step > 0 ? stops[step - 1] : null
  function close() {
    setStep(null)
    try { localStorage.setItem('phase.tour', 'done') } catch {}
    if (card.current?.contains(document.activeElement)) document.querySelector('.tour-start')?.focus()
  }
  useLayoutEffect(() => {
    if (step == null || paused) return
    const node = target && Array.from(document.querySelectorAll(target[1])).find(el => el.getClientRects().length)
    if (step && !card.current.contains(document.activeElement)) {
      card.current.querySelector('.primary').focus({ preventScroll:true })
    }
    node?.classList.add('tour-highlight')
    if (node) {
      if (node.closest('.studio-nav')) node.scrollIntoView({ inline:'nearest', block:'nearest' })
      const rect = node.getBoundingClientRect()
      card.current.classList.toggle('place-left', rect.right > innerWidth - 374 && rect.bottom > innerHeight - 312)
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    function outside(e) {
      if (card.current?.contains(e.target) || e.defaultPrevented) return
      if (e.key === 'Tab' && e.target === document.body) {
        e.preventDefault()
        card.current.querySelector('.primary').focus({ preventScroll:true })
        return
      }
      close()
    }
    document.addEventListener('keydown', onKey, true)
    // The invitation never blocks a first action. During the actual tour,
    // people can operate the highlighted controls while keeping the guide.
    if (!step) {
      document.addEventListener('pointerdown', outside, true)
      document.addEventListener('keydown', outside, true)
    }
    return () => {
      node?.classList.remove('tour-highlight')
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', outside, true)
    }
  }, [step, paused])
  if (step == null || paused) return null
  const last = step === stops.length
  return <section ref={card} data-invite={step === 0 || undefined} className="tour-card" aria-label="Studio walkthrough">
    <div className="tour-header"><Compass size={17}/>{target ? target[0] : 'Quick tour'}
      {step > 0 && <code>{step} / {stops.length}</code>}
      <button aria-label="Dismiss walkthrough" onClick={close}><X size={15}/></button>
    </div>
    <div aria-live="polite" aria-atomic="true">
      <h2>{target ? target[2] : 'Welcome to Phase'}</h2>
      <p>{target ? target[3] : 'Press Play to hear your project, or take a short tour of the studio, from editing a clip to saving a mix.'}</p>
    </div>
    {step > 0 && <div className="tour-progress"><i style={{ width:100 * step / stops.length + '%' }}/></div>}
    <div className="tour-actions">
      <button onClick={close}>Skip tour</button>
      <div className="spacer"/>
      {step > 0 && <button aria-label="Previous tour step" onClick={() => setStep(step - 1)}><ArrowLeft/></button>}
      <button className="primary" onClick={last ? close : () => setStep(step + 1)}>
        {last ? 'Finish tour' : step ? 'Next' : 'Start tour'}{last ? <Check/> : <ArrowRight/>}
      </button>
    </div>
  </section>
}

const explanations = {
  'Play': 'Start the current playback mode. Imported code requires your approval before it runs.',
  'Update': 'Apply pending edits to the playing set. Edits stay silent until the change reaches the audio clock.',
  'Resume': 'Continue playback from the paused position.',
  'Pause': 'Pause here and keep the position for Resume.',
  'Stop (⌘ .)': 'Stop playback and finish an active performance capture.',
  'Mute output': 'Silence your monitor. Exported levels and the recorded live mix stay unchanged.',
  'Unmute output': 'Restore the last monitor volume.',
  'Projects': 'Open, save, rename or duplicate a project and review previous versions.',
  'Settings': 'Adjust the workspace layout, editor and keyboard controls.',
  'Quick actions': 'Search commands, patterns and instruments. Press ⌘ K or Ctrl K from anywhere.',
  'Import': 'Bring in a Phase backup, code, instruments or recordings.',
  'Export': 'Render audio and stems, record the live mix or save a portable project backup.',
  'New pattern': 'Create a Strudel file, a piano or drum part, or a modular graph.',
  'Code Editor': 'Edit the selected pattern without changing what the transport plays.',
  'Sound Lab': 'Design an instrument, play notes or shape a recording.',
  'Sample library': 'Import recordings, edit source BPM and key, manage packs or place audio.',
  'Scenes': 'Launch groups of clips in time and record their placements into Arrange.',
  'Open in nodes': 'View this pattern as nodes. If conversion stops, jump to the highlighted code. Your source stays intact.',
  'Make independent': 'Copy the pattern for this clip so edits leave other placements unchanged.',
  'Make visual copy': 'Copy supported code into a piano roll or drum pattern. The original stays available.',
  'Capture selection': 'Recover notes that actually played, including generated notes. The editable copy starts muted.',
  'Pattern & mixer': 'Start a Live take. Finish to review the captured patterns and mixer changes before arranging them.',
  'Played notes': 'Choose from recent playback and turn the notes into an editable piano roll or drum pattern.',
  'Stereo mix': 'Record the playing master output as a WAV file. Press Finish stereo mix to download it.',
  'Audio input': 'Record a microphone, an audio interface or the studio mix to the timeline.',
  'Record audio': 'Record from the playhead onto a track. Choose a source and a count-in before starting.',
  'Input source': 'Choose a microphone or line input, or record the studio mix without using a microphone.',
  'Count-in': 'Hear the tempo for a few beats before recording starts.',
  'Tempo & meter': 'Add tempo and time signature changes along the timeline.',
  'Snap': 'Align clip edges and selections to a musical division. Choose Free for single-tick edits.',
  'Undo project edit': 'Reverse the most recent project change. Code editors also have their own typing history.',
  'Redo project edit': 'Reapply the last project change you undid.',
  'Track folders': 'Group related tracks so you can collapse them together in Arrange.',
  'New sound': 'Create a new playable instrument in Sound Lab.',
  'Randomize sound': 'Generate a variation of the current sound. Use Undo to return to the previous settings.',
  'Resample to instrument': 'Render a passage of music to use as the source of a playable instrument.',
  'Modulation source': 'Choose the control or signal that will change another parameter.',
  'Modulation destination': 'Choose which sound parameter the source will move. Set the depth after adding a route.',
  'Cutoff': 'Set the frequency where the filter starts shaping the sound.',
  'Resonance': 'Emphasize frequencies near the filter cutoff.',
  'Attack': 'Set how long the sound takes to reach full level after a key press.',
  'Decay': 'Set how quickly the sound falls from its peak to the sustain level.',
  'Sustain': 'Set the level held while the key is down.',
  'Release': 'Set how long the sound fades after the key is released.',
  'LFO shape': 'Choose the repeating movement that modulates the target.',
  'LFO target': 'Send the LFO to pitch, volume, filter cutoff or stereo pan.',
  'Keyboard velocity': 'Set how hard the preview keyboard plays each note.',
  'Devices': 'Adjust the selected track’s effects in signal order. Choose Routing for sends, ducking, buses and freeze.',
  'Takes': 'Listen to alternate recordings. Select a time range on the ruler to replace just that part.',
  'Automation': 'Draw changes over time and use Apply lane to save them. In Arrange, show the same curve under the track.',
  'Nodes': 'Play a modular pattern, connect musical controls and place the result on the timeline.',
  'Visualizer': 'Inspect master or channel audio and see the visuals supplied by running code.',
  'Mixer': 'Drag faders up or down. Scroll sideways to reach more channels. Open FX for routing or maximize to see the full mixer.',
  'Console': 'Read playback messages and jump to code errors.',
  'Visualization': 'Choose a waveform, frequency view or played-note display. Code views appear when supported.',
  'Maximize panel': 'Fill the workspace with this panel. Escape returns to the previous split.',
  'Collapse panel': 'Hide this panel and keep its tabs available.',
  'Zoom in': 'Spread the timeline out for finer edits. Option or Alt + scroll zooms around the pointer.',
  'Zoom out': 'See a wider time range. Click the percentage to return to 100%.',
  'Reset zoom': 'Restore 100% horizontal zoom.',
  'Duck from': 'Choose the channel whose signal lowers this channel.',
  'Duck depth': 'Set how far this channel drops when the source plays.',
  'Swing': 'Delay alternating steps to shift the groove.',
  'Ghost': 'Show other notes as visual guides without changing playback.',
  'Tune': 'Change pitch in semitones. Twelve semitones make one octave.',
  'Fine': 'Adjust tuning in cents. One hundred cents make one semitone.',
}

function describe(el) {
  const title = el.getAttribute('title')
  const name = el.getAttribute('aria-label') || title || el.textContent.trim()
  const lookup = key => Object.hasOwn(explanations, key) && explanations[key]
  const tip = el.dataset.tip || el.closest('label[data-tip]')?.dataset.tip || lookup(name)
    || lookup(title) || (title && title !== name ? title : null)
  if (tip) return tip
  if (/^Mute /.test(name)) return 'Silence this part while leaving its content in place.'
  if (/^Solo /.test(name)) return 'Listen to this part with the other soloed channels.'
  if (/^Open pattern /.test(name)) return 'Open this pattern in its editor. The playback mode stays the same.'
  if (/^Sends and routing/.test(name)) return 'Edit sends, sidechain ducking, output, EQ and automation.'
  return title
}

// Render inside the active native dialog when needed, above the modal backdrop.
// Delegation also covers controls created later in menus, clips and instruments.
export function Tooltips() {
  const [tip, show] = useState(null)
  const box = useRef(null)
  useEffect(() => {
    let current, timer
    function hide() {
      clearTimeout(timer)
      current = null
      show(null)
    }
    function enter(e) {
      if (e.pointerType === 'touch' || e.buttons || !e.target.closest) return
      if (e.type === 'focusin' && !e.target.matches(':focus-visible')) return
      const el = e.target.closest('[data-tip],button,[title],[aria-label][role=slider],select[aria-label],input[aria-label]')
      if (el === current) return
      hide()
      if (!el || el.closest('.cm-editor, .tour-card, [role=tooltip]')) return
      const text = describe(el)
      if (!text) return
      current = el
      timer = setTimeout(() => {
        if (el.isConnected && el.getClientRects().length) show({ el, text })
      }, e.type === 'focusin' ? 220 : 520)
    }
    function leave(e) {
      if (current && !current.contains(e.relatedTarget)) hide()
    }
    const events = { pointerover:enter, focusin:enter, pointerout:leave, focusout:hide, pointerdown:hide, keydown:hide, scroll:hide }
    for (const [name, handler] of Object.entries(events)) document.addEventListener(name, handler, true)
    window.addEventListener('resize', hide)
    return () => {
      clearTimeout(timer)
      for (const [name, handler] of Object.entries(events)) document.removeEventListener(name, handler, true)
      window.removeEventListener('resize', hide)
    }
  }, [])
  useLayoutEffect(() => {
    if (!tip) return
    const node = box.current, { el } = tip, r = el.getBoundingClientRect()
    const x = (r.left + r.right - node.offsetWidth) / 2
    const y = r.bottom + 9 + node.offsetHeight < innerHeight ? r.bottom + 9 : r.top - node.offsetHeight - 9
    node.style.left = Math.max(6, Math.min(x,innerWidth - node.offsetWidth - 6)) + 'px'
    node.style.top = Math.max(6,y) + 'px'
    const previous = el.getAttribute('aria-describedby')
    el.setAttribute('aria-describedby', [previous, node.id].filter(Boolean).join(' '))
    const observer = new ResizeObserver(() => { if (!el.getClientRects().length) show(null) })
    observer.observe(el)
    return () => {
      observer.disconnect()
      if (previous) el.setAttribute('aria-describedby', previous)
      else el.removeAttribute('aria-describedby')
    }
  }, [tip])
  return tip && createPortal(<div ref={box} id="phase-control-tip" role="tooltip">{tip.text}</div>, tip.el.closest('dialog') || document.body)
}
