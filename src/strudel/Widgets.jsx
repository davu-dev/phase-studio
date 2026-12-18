import { ChangeSet, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { getInteractive, setLiveControls } from '../engine.js'
import { attachVisual } from './visuals.js'
import './visuals.css'

const setRun = StateEffect.define()
const empty = { decorations: Decoration.none }
const clean = (text) => text.replace(/\r\n?/g, '\n')
const anchored = (mapping, from, to) => [mapping.mapPos(from, -1), mapping.mapPos(to, 1)]
const span = (mapping, widget) => anchored(mapping, widget.from, widget.to)

function commit(view, widget, patch, insert) {
  const state = view.state.field(liveWidgets)
  if (!state.mapping || state.spec !== getInteractive()?.spec) return
  const [from, to] = span(state.mapping, widget)
  setLiveControls(patch)
  if (widget.runtimeOnly) return
  if (view.state.doc.sliceString(from, to) !== insert)
    view.dispatch({ changes: { from, to, insert }, userEvent: 'input.widget' })
}

class Slider extends WidgetType {
  constructor(widget) {
    super()
    this.widget = widget
  }
  eq(other) {
    return other.widget === this.widget
  }
  toDOM(view) {
    const w = this.widget
    const input = document.createElement('input')
    Object.assign(input, {
      type: 'range',
      className: 'cm-strudel-slider',
      min: w.min,
      max: w.max,
      step: w.step,
    })
    input.value = getInteractive()?.inputs[w.id] ?? w.value
    input.title = w.runtimeOnly
      ? 'Computed default · Drag to adjust the live value until Update. The expression is preserved.'
      : 'Drag to update this value in the code and the playing pattern.'
    input.setAttribute(
      'aria-label',
      'Strudel slider on line ' +
        view.state.doc.lineAt(span(view.state.field(liveWidgets).mapping, w)[0]).number,
    )
    input.addEventListener('input', () => commit(view, w, { [w.id]: input.valueAsNumber }, input.value))
    input.dataset.control = w.id
    return input
  }
}

class Steps extends WidgetType {
  constructor(widget) {
    super()
    this.widget = widget
  }
  eq(other) {
    return other.widget === this.widget
  }
  toDOM(view) {
    const w = this.widget
    const container = document.createElement('div')
    container.className = 'cm-strudel-steps'
    const highId = w.id + '_hi'
    const read = () => {
      const inputs = getInteractive()?.inputs ?? {}
      const low = inputs[w.id] ?? w.value
      const high = inputs[highId] ?? w.high
      return Array.from({ length: w.steps }, (_, i) => !!((i < 32 ? low : high) & (1 << i)))
    }
    container.dataset.control = w.id
    const buttons = read().map((active, i) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('aria-label', 'Beat ' + (i + 1) + ' of ' + w.steps)
      button.setAttribute('aria-pressed', active)
      button.addEventListener('click', () => {
        const cells = read()
        cells[i] = !cells[i]
        const low = cells.slice(0, 32).reduce((sum, on, n) => sum + on * 2 ** n, 0)
        const high = cells.slice(32).reduce((sum, on, n) => sum + on * 2 ** n, 0)
        const patch = { [w.id]: low, ...(w.steps > 32 && { [highId]: high }) }
        const text =
          w.type === 'struct'
            ? cells.map((on) => (w.binary ? Number(on) : on ? 'x' : '~')).join(' ')
            : cells.flatMap((on, index) => (on ? [index] : [])).join(',') || '~'
        commit(view, w, patch, text)
        buttons.forEach((b, n) => b.setAttribute('aria-pressed', cells[n]))
      })
      container.append(button)
      return button
    })
    return container
  }
}

class Plot extends WidgetType {
  constructor(widget, spec) {
    super()
    this.widget = widget
    this.spec = spec
    this.release = new WeakMap()
  }
  eq(other) {
    return other.widget === this.widget
  }
  toDOM() {
    const { type, options } = this.widget
    const round = ['spiral', 'pitchwheel'].includes(type)
    const size = Number(options.size) || 200
    const height = Number(options.height) || (round ? size : type === 'print' ? 100 : 60)
    const width = Number(options.width) || (round ? size : 500)
    const el = document.createElement('canvas')
    el.className = 'cm-strudel-plot'
    el.dataset.strudelVisual = type
    el.setAttribute('aria-label', 'Inline Strudel ' + type)
    el.style.height = Math.min(600, Math.max(height, 24)) + 'px'
    el.style.width = Math.min(1600, Math.max(width, 48)) + 'px'
    this.release.set(el, attachVisual(el, this.spec, [this.widget]))
    return el
  }
  destroy(el) {
    this.release.get(el)?.()
  }
}

function decorate(state, doc) {
  const decorations = []
  for (const entry of state.entries) {
    const { widget, element } = entry
    const [from, to] = span(state.mapping, widget)
    if (to <= from || to > doc.length) continue
    const slider = widget.type === 'slider'
    const position = slider ? from : doc.lineAt(to).to
    decorations.push(
      Decoration.widget({ widget: element, side: slider ? -1 : 1, block: !slider }).range(position),
    )
  }
  return { ...state, decorations: Decoration.set(decorations, true) }
}

// Keep the worker's original offsets separate from the current editor
// coordinates. Never use a stale range to replace manually edited code.
export const liveWidgets = StateField.define({
  create: () => empty,
  update(state, tr) {
    for (const effect of tr.effects) if (effect.is(setRun)) return effect.value
    if (!state.mapping || !tr.docChanged) return state
    const entries = tr.isUserEvent('input.widget')
      ? state.entries
      : state.entries.filter(({ widget }) => {
          const [from, to] = span(state.mapping, widget)
          return !tr.changes.touchesRange(from, to)
        })
    return decorate({ ...state, entries, mapping: state.mapping.composeDesc(tr.changes) }, tr.newDoc)
  },
  provide: (field) => EditorView.decorations.from(field, (state) => state.decorations),
})

export function bindWidgets(view, file, playing) {
  const previous = view.state.field(liveWidgets)
  const spec = playing ? getInteractive()?.spec : null
  if (spec === previous.spec || (!spec && previous === empty)) return previous
  const source = spec?.sources.find((f) => f.id === file.id)
  const doc = view.state.doc
  let next = empty
  if (source && source.code === file.code) {
    const offset = (index) => clean(source.code.slice(0, index)).length
    const entries = spec.widgets
      .filter((w) => w.fileId === file.id)
      .map((w) => {
        const widget = { ...w, from: offset(w.from), to: offset(w.to) }
        const element =
          w.type === 'slider'
            ? new Slider(widget)
            : w.type === 'beat' || w.type === 'struct'
              ? new Steps(widget)
              : new Plot(widget, spec)
        return { widget, element }
      })
    next = decorate(
      { spec, source: source.code, entries, mapping: ChangeSet.empty(doc.length).desc, offset },
      doc,
    )
  } else if (spec) next = { ...empty, spec }
  view.dispatch({ effects: setRun.of(next) })
  return next
}

export function mappedToken(state, source, start, end, doc) {
  if (!state.mapping || state.source !== source || !(start >= 0 && end > start && end <= source.length))
    return
  const from = state.mapping.mapPos(state.offset(start), 1)
  const to = state.mapping.mapPos(state.offset(end), -1)
  if (from < to && doc.sliceString(from, to) === clean(source.slice(start, end))) return [from, to]
}
