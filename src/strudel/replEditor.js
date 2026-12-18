import { minimalSetup } from 'codemirror'
import { EditorState, Facet, Prec } from '@codemirror/state'
import {
  EditorView, lineNumbers, highlightActiveLineGutter, highlightActiveLine,
  dropCursor, rectangularSelection, crosshairCursor, hoverTooltip, keymap,
} from '@codemirror/view'
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap, autocompletion, completionKeymap } from '@codemirror/autocomplete'
import { indentWithTab, toggleLineComment } from '@codemirror/commands'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { lintKeymap } from '@codemirror/lint'
import { emacs } from '@replit/codemirror-emacs'
import { vim, Vim } from '@replit/codemirror-vim'
import { vscodeKeymap } from '@replit/codemirror-vscode-keymap'
import { editorThemes } from './editorThemes/index.js'
import { reference } from './replReference.js'
import { soundHints } from '../workshop/pattern.js'

const activeEditor = Facet.define({ combine: (values) => values[0] })
// Actions belong to this editor, including after a tab or project switch.
Vim.defineEx('write', 'w', (cm) => cm.cm6.state.facet(activeEditor)?.current.onRun?.())
Vim.defineEx('quit', 'q', (cm) => cm.cm6.state.facet(activeEditor)?.current.onStop?.())
Vim.defineOperator('toggleComment', (cm, args, ranges, anchor) => {
  toggleLineComment(cm.cm6)
  return anchor
})
Vim.mapCommand('gc', 'operator', 'toggleComment', {}, { isEdit: true })

const docs = new Map()
for (const row of [...reference, ...soundHints]) {
  for (const name of [row.name, ...row.aliases]) {
    if (!name.startsWith('_') && !docs.has(name)) docs.set(name, row)
  }
}

function hint(name) {
  const row = docs.get(name)
  const dom = document.createElement('div')
  dom.className = 'repl-hint'
  const title = document.createElement('strong')
  title.textContent = name + '(' + row.params.join(', ') + ')'
  dom.append(title, document.createTextNode(row.detail))
  if (row.examples.length) {
    const pre = document.createElement('pre')
    pre.textContent = row.examples[0]
    dom.append(pre)
  }
  return dom
}

export function documentedCompletions(entries, methodsOnly = false) {
  const results = new Map(entries.map((entry) => [entry.label, entry]))
  for (const [label, row] of docs) {
    if (methodsOnly && !row.id.startsWith('Pattern#')) continue
    if (!/^[a-zA-Z][\w$]*$/.test(label)) continue
    const known = results.get(label)
    results.set(label, {
      label, type: 'function', detail: row.params.join(', '),
      ...known, info: () => hint(label),
    })
  }
  return [...results.values()]
}

// Read the modifier on the editor's own pointer events. There is no
// page-level keyboard listener to leave attached after a tab closes.
const hovering = new WeakSet()
const hints = [
  EditorView.domEventHandlers({
    mousemove(e, view) {
      if (e.ctrlKey) hovering.add(view)
      else hovering.delete(view)
    },
    mouseleave(_, view) { hovering.delete(view) },
    keyup(e, view) { if (!e.ctrlKey) hovering.delete(view) },
  }),
  hoverTooltip((view, pos) => {
    if (!hovering.has(view)) return null
    const word = view.state.wordAt(pos)
    if (!word) return null
    const name = view.state.sliceDoc(word.from, word.to)
    if (!docs.has(name)) return null
    return { pos: word.from, end: word.to, arrow: true, create: () => ({ dom: hint(name) }) }
  }, { hoverTime: 10 }),
]

export function baseEditor(latest) {
  return [
    activeEditor.of(latest),
    lineNumbers(), highlightActiveLineGutter(), foldGutter(), dropCursor(),
    indentOnInput(), highlightActiveLine(), highlightSelectionMatches(),
    keymap.of([...searchKeymap, ...foldKeymap, ...lintKeymap]),
    minimalSetup,
  ]
}

export function editorOptions(settings, highlights) {
  const { theme, keybindings } = settings
  const palette = Object.hasOwn(editorThemes, theme) && editorThemes[theme].default
  const bindings = keybindings === 'vim' ? vim() : keybindings === 'emacs' ? emacs()
    : keybindings === 'vscode' ? keymap.of(vscodeKeymap) : []
  const multi = settings.multiCursor || keybindings === 'vim'
  return [
    palette || [EditorView.theme({}, { dark: true }), syntaxHighlighting(highlights)],
    Prec.high(bindings),
    EditorState.allowMultipleSelections.of(multi),
    multi ? [rectangularSelection(), crosshairCursor(), EditorView.clickAddsSelectionRange.of((e) => e.metaKey || e.ctrlKey)] : [],
    settings.matchBrackets ? bracketMatching() : [],
    settings.closeBrackets ? [closeBrackets(), Prec.high(keymap.of(closeBracketsKeymap))] : [],
    settings.complete ? [autocompletion(), Prec.high(keymap.of(completionKeymap))] : [],
    settings.tabIndent ? keymap.of([indentWithTab]) : [],
    settings.tooltips ? hints : [],
  ]
}

const fontFamilies = {
  studio: 'var(--mono)', monospace: 'monospace', Courier: 'Courier, monospace', sans: 'Inter, sans-serif',
}

export function editorStyle(settings, size) {
  const name = settings.theme
  const palette = Object.hasOwn(editorThemes, name) ? editorThemes[name].settings : {}
  return {
    '--code-size': size + 'px',
    '--code-font': Object.hasOwn(fontFamilies, settings.fontFamily) ? fontFamilies[settings.fontFamily] : fontFamilies.studio,
    '--code-caret': palette.caret,
    '--code-gutter': palette.gutterBackground ?? palette.background,
    '--code-numbers': palette.gutterForeground ?? palette.foreground,
    '--code-active': palette.lineHighlight,
  }
}
