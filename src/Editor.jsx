import React, { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react'
import { Compartment, EditorState, Prec, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, keymap } from '@codemirror/view'
import { javascript, javascriptLanguage } from '@codemirror/lang-javascript'
import { indentUnit, HighlightStyle, syntaxTree } from '@codemirror/language'
import { redo, toggleLineComment, undo } from '@codemirror/commands'
import { closeCompletion, snippetCompletion } from '@codemirror/autocomplete'
import { openSearchPanel, search } from '@codemirror/search'
import { setDiagnostics } from '@codemirror/lint'
import { tags } from '@lezer/highlight'
import { builtInSounds } from './synth.js'
import { bindWidgets, liveWidgets, mappedToken } from './strudel/Widgets.jsx'
import { baseEditor, documentedCompletions, editorOptions, editorStyle } from './strudel/replEditor.js'
import { replDefaults } from './strudel/ReplSettings.jsx'
import './editor.css'

const highlights = HighlightStyle.define([
  { tag: tags.comment, color: '#929caf', fontStyle: 'italic' },
  { tag: tags.string, color: '#8ce6c9' },
  { tag: [tags.number, tags.bool, tags.null], color: '#c4aaff' },
  { tag: [tags.keyword, tags.labelName], color: '#ff91a8' },
  { tag: [tags.operator, tags.punctuation], color: '#c4c8d0' },
  { tag: [tags.variableName, tags.propertyName], color: '#8ecbff' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#ffcf91' },
])

const patterns = {
  note: 'notes or MIDI numbers',
  n: 'scale degrees or indices',
  s: 'sound',
  sound: 'sound',
  bank: 'drum kit',
  chord: 'chord symbols',
  scale: 'root and mode',
  voicing: 'chord voicing',
  transpose: 'semitones',
  gain: 'level',
  postgain: 'output level',
  pan: 'stereo position',
  velocity: 'strength',
  lpf: 'low pass · Hz',
  hpf: 'high pass · Hz',
  bpf: 'band pass · Hz',
  lpq: 'resonance',
  attack: 'seconds',
  decay: 'seconds',
  sustain: 'level',
  release: 'seconds',
  adsr: 'a:d:s:r',
  room: 'reverb send',
  delay: 'delay send',
  delaytime: 'seconds',
  delayfeedback: 'feedback',
  distort: 'drive',
  vib: 'vibrato',
  wt: 'wavetable position · 0 to 1',
  ir: 'impulse response · sample name',
  irbegin: 'impulse start · 0 to 1',
  irspeed: 'impulse speed · negative for reverse',
  speed: 'signed playback rate',
  begin: 'sample start',
  end: 'sample end',
  loop: 'loop sample',
  loopBegin: 'loop start',
  loopEnd: 'loop end',
  cut: 'sample choke group',
  chop: 'sample slices',
  slice: 'sample slices',
  splice: 'time-fit slices',
  unit: 'sample time unit',
  fast: 'speed up',
  slow: 'slow down',
  late: 'delay · cycles',
  early: 'advance · cycles',
  rev: 'reverse',
  palindrome: 'alternate direction',
  every: 'cycles, transform',
  sometimes: 'transform',
  rarely: 'transform',
  often: 'transform',
  degradeBy: 'probability',
  euclid: 'pulses, steps',
  struct: 'rhythm',
  mask: 'gates',
  swing: 'subdivision',
  add: 'add values',
  mul: 'multiply values',
  range: 'min, max',
  legato: 'duration factor',
  ply: 'repeats',
  off: 'time, transform',
  jux: 'stereo transform',
  echo: 'count, time, feedback',
  stack: 'layer patterns',
  cat: 'alternate cycles',
  seq: 'sequence',
  choose: 'random choice',
  orbit: 'effects bus · zero-based',
  fm: 'FM depth',
  fmh: 'FM harmonic ratio',
  crush: 'bit depth',
  phaser: 'phaser rate',
  csound: 'Csound instrument · Live and Arrange',
  csoundm: 'Csound instrument with MIDI p-fields',
  midi: 'selected output · Connections',
  midichan: 'MIDI channel 1–16',
  osc: 'local OSC bridge · Connections',
  superdirt: 'local SuperDirt bridge',
  serial: 'baud rate · Connections',
  mqtt: 'selected broker · Connections',
  beat: 'active beats, step count',
  ...Object.fromEntries(['punchcard','pianoroll','scope','spectrum','meter','spectrogram','pitchwheel','spiral','wordfall','print']
    .flatMap(name=>[[name,'Visualizer · Strudel Live'],['_'+name,'inline · Strudel Live']])),
}
const globals = {
  initHydra: 'start a WebGL visual · Strudel Live',
  H: 'modulate Hydra with a pattern',
  loadCsound: 'inline orchestra text',
  loadOrc: 'review a remote HTTPS orchestra',
  setCsoundLatency: 'live return compensation · 0–80 ms',
  midin: 'controller input · Connections',
  midikeys: 'note input · Connections',
  websocket: 'JSON input · Connections',
  gamepad: 'controller index · Connections',
  micBand: 'microphone band · 0 to 7',
  samples: 'register sample map',
  setcpm: 'cycles per minute',
  setcps: 'cycles per second',
  arrange: '[cycles, pattern], …',
  run: 'number of steps',
  irand: 'random integer',
  mini: 'mini notation',
  slider: 'value, min, max, step · Strudel Live',
  keyDown: 'held key or chord · Strudel Live',
}
const noArgs = new Set(['rev', 'palindrome', 'voicing'])
function functions(entries) {
  return Object.entries(entries).map(([label, detail]) =>
    snippetCompletion(label + (noArgs.has(label) ? '()' : '(${})'), {
      label,
      detail,
      type: 'function',
      boost: 5,
    }),
  )
}
const methods = documentedCompletions(functions(patterns), true)
const topLevel = documentedCompletions([
  ...methods,
  ...functions(globals),
  ...['sine', 'saw', 'tri', 'square', 'rand', 'perlin', 'silence', 'mousex', 'mousey', 'mouseX', 'mouseY', 'micPeak', 'micLevel'].map((label) => ({
    label,
    type: 'constant',
  })),
])
const sounds = builtInSounds.map((label) => ({ label, type: 'constant', detail: 'built-in' }))

function completions(context, patches, packOptions) {
  const { state, pos, explicit } = context
  const node = syntaxTree(state).resolveInner(pos, -1)
  const word = context.matchBefore(/[\w$]*/)
  if (!word || /Comment|RegExp/.test(node.name)) return null
  if (/^(String|TemplateString)$/.test(node.name)) {
    const before = state.sliceDoc(Math.max(0, node.from - 32), node.from)
    if (/["'`]/.test(state.sliceDoc(node.from + 1, pos))) return null
    const options = packOptions?.()
    const banks = [...new Set(['tr808','tr909',...(options?.banks ?? [])])].map(label=>({label,type:'constant',detail:'drum kit'}))
    if (/\bbank\s*\(\s*$/.test(before)) return { from: word.from, options: banks, validFor: /^\w*$/ }
    if (!/\b(?:s|sound)\s*\(\s*$/.test(before)) return null
    const project = patches.map((p) => ({ label: p.slug, detail: p.name, type: 'variable', boost: 10 }))
    const packs = options?.names.map(label=>({label,detail:'sample',type:'constant'})) ?? []
    return { from: word.from, options: [...project, ...packs, ...sounds], validFor: /^\w*$/ }
  }
  const chained = word.from > 0 && state.sliceDoc(word.from - 1, word.from) === '.'
  if ((!explicit && !chained && !word.text) || /^\d/.test(word.text)) return null
  return { from: word.from, options: chained ? methods : topLevel, validFor: /^[\w$]*$/ }
}

const wrapMode = new Compartment()
const indentMode = new Compartment()
const replMode = new Compartment()
function indentation(spaces = 2) {
  return [EditorState.tabSize.of(spaces), indentUnit.of(' '.repeat(spaces))]
}

// Navigate the literal $ pattern markers without changing source or undo history.
function jumpLayer(view, forward) {
  const at = view.state.selection.main.head
  const code = view.state.doc.toString()
  const position = forward ? code.indexOf('$', at + 1) : at ? code.lastIndexOf('$', at - 1) : -1
  const target = position >= 0 ? position : forward ? code.indexOf('$') : code.lastIndexOf('$')
  if (target >= 0) view.dispatch({ selection:{ anchor:target }, scrollIntoView:true })
}
const highlightNotes = StateEffect.define()
const liveMark = Decoration.mark({ class: 'cm-sounding' })
const liveNotes = StateField.define({
  create: () => Decoration.none,
  update(previous, tr) {
    for (const effect of tr.effects) if (effect.is(highlightNotes)) return effect.value
    return tr.docChanged ? Decoration.none : previous
  },
  provide: (field) => EditorView.decorations.from(field),
})

// Keep transport updates out of React and dispatch only when the sounding tokens change.
function watchNotes(view, latest) {
  // The parser measures raw UTF-16 source. CodeMirror stores one character
  // per line break. Index CRLF pairs once per document, not once per note.
  let raw
  const breaks = []
  function offset(index) {
    let lo = 0, hi = breaks.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (breaks[mid] < index) lo = mid + 1
      else hi = mid
    }
    return index - lo
  }
  let frame,
    previous = ''
  const tick = () => {
    const { file, getActiveEvents } = latest.current
    if (file.code !== raw) {
      raw = file.code
      breaks.length = 0
      for (let i = raw.indexOf('\r\n'); i >= 0; i = raw.indexOf('\r\n', i + 2)) breaks.push(i)
    }
    const widgets = bindWidgets(view,file,true)
    const ranges = new Map()
    for (const event of latest.current.repl.highlightPattern ? getActiveEvents() : []) {
      if (!Array.isArray(event.locations)) continue
      for (const location of event.locations) {
        if ((location?.fileId ?? event.fileId) !== file.id) continue
        const { start, end } = location ?? {}
        const source = location?.code ?? event.code
        if (source !== file.code) {
          const mapped = mappedToken(widgets,source,start,end,view.state.doc)
          if (mapped) ranges.set(mapped.join('-'),mapped)
          continue
        }
        if (
          Number.isInteger(start) &&
          Number.isInteger(end) &&
          start >= 0 &&
          start < end &&
          end <= raw.length
        ) {
          const from = offset(start), to = offset(end)
          if (from < to && to <= view.state.doc.length) ranges.set(from + '-' + to, [from, to])
        }
      }
    }
    const key = [...ranges.keys()].join(',')
    if (key !== previous) {
      const marks = [...ranges.values()].map(([from, to]) => liveMark.range(from, to))
      view.dispatch({ effects: highlightNotes.of(Decoration.set(marks, true)) })
      previous = key
    }
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(frame)
    if (previous && !view.destroyed) view.dispatch({ effects: highlightNotes.of(Decoration.none) })
  }
}

function reportCursor(state, latest) {
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  latest.current.onCursor?.({ line: line.number, col: head - line.from + 1 })
}

// Tempo changes and patterns added by Sound Lab should preserve the cursor,
// folds and undo history outside the edited region.
function syncDocument(view, code) {
  code = code.replace(/\r\n?/g,'\n')
  const previous = view.state.doc.toString()
  if (previous === code) return
  let from = 0,
    end = previous.length,
    nextEnd = code.length
  while (from < end && from < nextEnd && previous[from] === code[from]) from++
  while (end > from && nextEnd > from && previous[end - 1] === code[nextEnd - 1]) {
    end--
    nextEnd--
  }
  view.dispatch({
    changes: { from, to: end, insert: code.slice(from, nextEnd) },
    userEvent: 'input.external',
  })
}

function documentState(latest, selection, widgets) {
  const bindings = {
    Enter: () => latest.current.onRun?.(),
    '.': () => latest.current.onStop?.(),
    s: () => latest.current.onSave?.(),
    '/': toggleLineComment,
    f: openSearchPanel,
  }
  const commands = Object.entries(bindings).flatMap(([key, action]) =>
    ['Ctrl-', 'Meta-'].map((prefix) => ({
      key: prefix + key,
      stopPropagation: true,
      run(view) {
        if (['f', 's'].includes(key) && ['vscode', 'emacs'].includes(latest.current.repl.keybindings)) return false
        action(view)
        return true
      },
    })),
  )
  return EditorState.create({
    doc: latest.current.file.code,
    selection: selection ?? (latest.current.file.cursor && {
      anchor:Math.min(latest.current.file.cursor.anchor, latest.current.file.code.replace(/\r\n/g,'\n').length),
      head:Math.min(latest.current.file.cursor.head, latest.current.file.code.replace(/\r\n/g,'\n').length),
    }),
    extensions: [
      baseEditor(latest),
      Prec.highest(EditorView.domEventHandlers({
        blur(event,view) {
          // Moving from typing to an inline control must not replace the
          // focused input with a new editor while a gesture is starting.
          if (event.relatedTarget?.closest?.('.cm-strudel-slider, .cm-strudel-steps')) return false
          const { anchor, head } = view.state.selection.main
          latest.current.onCommit({anchor,head})
        },
        keydown(event, view) {
          if (latest.current.strudelKeys && event.altKey && !event.ctrlKey && !event.metaKey &&
              !event.shiftKey && !event.isComposing && !event.getModifierState('AltGraph')) {
            if (event.code === 'KeyQ' || event.code === 'KeyW') jumpLayer(view,event.code === 'KeyW')
            else if (event.code === 'Enter') latest.current.onRun?.()
            else if (event.code === 'Period') latest.current.onStop?.()
            else return false
            event.preventDefault()
            return true
          }
          if (!(event.ctrlKey || event.metaKey) || event.altKey) return false
          const key = event.key.toLowerCase()
          // The VS Code map owns Mod-K as a chord prefix. Registering the
          // same key as a standalone CM binding invalidates the entire map.
          if (key === 'k' && !event.shiftKey && !['vscode', 'emacs'].includes(latest.current.repl.keybindings)) {
            event.preventDefault()
            latest.current.onQuickActions?.()
            return true
          }
          if (key !== 'z' && key !== 'y') return false
          const forward = key === 'y' || event.shiftKey
          event.preventDefault()
          if (latest.current.drafting) {
            if (forward) redo(view)
            else if (!undo(view)) latest.current.onTravel('undo')
          } else latest.current.onTravel(forward ? 'redo' : 'undo')
          return true
        },
      })),
      javascript(),
      indentMode.of(indentation(latest.current.spaces)),
      search({ top: true }),
      replMode.of(editorOptions(latest.current.repl, highlights)),
      liveNotes,
      widgets ? liveWidgets.init(()=>widgets) : liveWidgets,
      EditorView.contentAttributes.of({
        'aria-label': 'Strudel code editor',
        spellcheck: 'false',
        autocorrect: 'off',
        autocapitalize: 'off',
      }),
      javascriptLanguage.data.of({ autocomplete: (ctx) => completions(ctx, [...(latest.current.patches ?? []), ...(latest.current.instruments ?? [])],latest.current.packOptions) }),
      wrapMode.of(latest.current.wrap ? EditorView.lineWrapping : []),
      Prec.highest(keymap.of(commands)),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some((t) => t.isUserEvent('input.external'))) {
          latest.current.onChange?.(update.state.doc.toString())
        }
        if (update.docChanged || update.selectionSet) reportCursor(update.state, latest)
      }),
    ],
  })
}

const Editor = forwardRef(function Editor(props, ref) {
  // Keep the CodeMirror instance and raw tab cursors across visual tabs,
  // without ever opening a generated expression as editable project text.
  const file = props.file?.kind || !props.file ? { id: null, code: '' } : props.file
  const { wrap = false, fontSize = 15, error, playing, getActiveEvents } = props
  const repl = useMemo(() => ({ ...replDefaults, ...props.preferences?.repl }), [props.preferences?.repl])
  const container = useRef(null)
  const editor = useRef(null)
  const latest = useRef(props)
  const documents = useRef(new Map())
  const activeId = useRef(file.id)
  const wasDraft = useRef(false)

  useLayoutEffect(() => {
    latest.current = { ...props, file, repl }
  })

  useLayoutEffect(() => {
    const view = new EditorView({ state: documentState(latest), parent: container.current })
    editor.current = view
    return () => {
      view.destroy()
      editor.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const view = editor.current
    if (activeId.current !== file.id) {
      closeCompletion(view)
      if (activeId.current && !wasDraft.current)
        documents.current.set(activeId.current, { state: view.state, scroll: view.scrollSnapshot() })
      const saved = documents.current.get(file.id)
      documents.current.delete(file.id)
      activeId.current = file.id
      view.setState(saved?.state ?? documentState(latest))
      view.dispatch({ effects: saved?.scroll ?? EditorView.scrollIntoView(0, { y: 'start' }) })
    }
    const reset = !props.drafting &&
      (wasDraft.current || view.state.doc.toString() !== file.code.replace(/\r\n?/g,'\n'))
    syncDocument(view, file.code)
    if (reset) {
      // The committed edit now belongs to the project history. Start a
      // fresh typing session without moving the caret or viewport.
      const scroll = view.scrollSnapshot()
      view.setState(documentState(latest, view.state.selection, view.state.field(liveWidgets)))
      view.dispatch({ effects: scroll })
    }
    wasDraft.current = props.drafting
  }, [file.id, file.code, props.drafting])

  useLayoutEffect(() => {
    reportCursor(editor.current.state, latest)
  }, [file.id])

  useLayoutEffect(() => {
    editor.current.dispatch({ effects: [
      wrapMode.reconfigure(wrap ? EditorView.lineWrapping : []),
      indentMode.reconfigure(indentation(props.spaces)),
    ] })
  }, [file.id, wrap, props.spaces])

  useLayoutEffect(() => {
    const view = editor.current
    view.dispatch({ effects: replMode.reconfigure(editorOptions(repl, highlights)) })
    view.requestMeasure()
  }, [file.id, repl])

  useLayoutEffect(() => {
    editor.current.requestMeasure()
  }, [fontSize, props.lineNumbers])

  useLayoutEffect(() => {
    const view = editor.current
    const line = error?.line
    const diagnostics = []
    if (Number.isInteger(line) && line > 0 && line <= view.state.doc.lines) {
      const { from, to, text } = view.state.doc.line(line)
      diagnostics.push({
        from: from + text.length - text.trimStart().length,
        to,
        severity: 'error',
        message: error.message || 'Pattern error',
      })
    }
    view.dispatch(setDiagnostics(view.state, diagnostics))
  }, [file.id, error?.line, error?.message])

  useLayoutEffect(() => {
    if (playing && getActiveEvents) return watchNotes(editor.current, latest)
    bindWidgets(editor.current,file,false)
  }, [file.id, playing, Boolean(getActiveEvents)])

  useImperativeHandle(
    ref,
    () => ({
      focus: () => editor.current.focus(),
      flash() {
        if (!latest.current.repl.flash || matchMedia('(prefers-reduced-motion: reduce)').matches) return
        editor.current.contentDOM.animate?.(
          [{ backgroundColor: 'rgba(255,225,148,.22)' }, { backgroundColor: 'transparent' }],
          { duration: 240, easing: 'ease-out' },
        )
      },
      find: () => openSearchPanel(editor.current),
      insert(text) {
        const view = editor.current
        view.dispatch({ ...view.state.replaceSelection(text), scrollIntoView: true, userEvent: 'input' })
        view.focus()
      },
      goToLine(n, column = 1) {
        const view = editor.current
        const line = view.state.doc.line(Math.max(1, Math.min(Math.trunc(n) || 1, view.state.doc.lines)))
        const anchor = Math.min(line.to, line.from + Math.max(0, (Math.trunc(column) || 1) - 1))
        view.dispatch({
          selection: { anchor },
          effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
        })
        view.focus()
      },
    }),
    [],
  )

  return <div ref={container} className="phase-editor" data-numbers={props.lineNumbers}
    data-active-line={props.activeLine} data-keymap={repl.keybindings} style={editorStyle(repl, fontSize)} />
})

export default Editor
