import React from 'react'
import { editorThemes } from './editorThemes/index.js'

export const replDefaults = {
  keybindings: 'codemirror',
  fontFamily: 'studio',
  theme: 'studio',
  matchBrackets: true,
  closeBrackets: true,
  complete: true,
  tabIndent: true,
  multiCursor: true,
  highlightPattern: true,
  tooltips: false,
  flash: false,
}

const options = {
  keybindings: ['Editor keybindings', { codemirror: 'CodeMirror', emacs: 'Emacs', vim: 'Vim', vscode: 'VS Code' }],
  fontFamily: ['Editor font', { studio: 'JetBrains Mono', monospace: 'System monospace', Courier: 'Courier', sans: 'Inter' }],
  theme: ['Editor colors', { studio: 'Studio', ...Object.fromEntries(Object.keys(editorThemes).map((name) => [name, name])) }],
}

const toggles = {
  matchBrackets: 'Match brackets',
  closeBrackets: 'Close brackets and quotes',
  complete: 'Autocomplete',
  tabIndent: 'Indent with Tab',
  multiCursor: 'Multiple cursors',
  highlightPattern: 'Highlight playing notes',
  tooltips: 'Show hints with Ctrl and hover',
  flash: 'Flash on evaluation',
}

export function ReplSettings({ prefs, setPrefs }) {
  const settings = { ...replDefaults, ...prefs.repl }
  const update = (key, value) => setPrefs({ ...prefs, repl: { ...settings, [key]: value } })
  return (
    <details className="repl-settings">
      <summary>Strudel editor options</summary>
      {Object.entries(options).map(([key, [label, values]]) => (
        <label className="dialog-line" key={key}>
          {label}
          <select value={settings[key]} onChange={(e) => update(key, e.target.value)}>
            {Object.entries(values).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      ))}
      {settings.keybindings === 'vim' && <small>Use :w to evaluate, :q to stop and gc to comment.</small>}
      {Object.entries(toggles).map(([key, label]) => (
        <label className="dialog-line" key={key}>
          {label}
          <input type="checkbox" checked={settings[key]} onChange={(e) => update(key, e.target.checked)} />
        </label>
      ))}
    </details>
  )
}
