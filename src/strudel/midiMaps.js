// URI expansion is shared between the worker's declaration and the host's
// explicit download. A declaration never initiates a request.
export function midiMapURL(spec) {
  const invalid = () => Error('Use a public HTTPS MIDI map URL or github:owner/repository.')
  if (typeof spec !== 'string' || spec.length > 1024 || /[\s\\?#]/.test(spec)) throw invalid()
  if (spec.startsWith('github:')) {
    const parts = spec.slice(7).replace(/\/$/, '').split('/')
    if (parts.length < 2 || parts.some((part) => !/^[\w.-]+$/.test(part) || /^\.{1,2}$/.test(part)))
      throw invalid()
    if (parts.length === 2) parts.push('main')
    return 'https://raw.githubusercontent.com/' + parts.join('/') + '/midimap.json'
  }
  if (!/^https:\/\//i.test(spec) || !URL.canParse(spec)) throw invalid()
  const url = new URL(spec)
  if (url.username || url.password || url.href.length > 1024) throw invalid()
  return url.href
}

export function parseMidiMaps(text) {
  const invalid = () => Error('Invalid MIDI map. Use named control maps with CC numbers from 0 to 127.')
  let maps
  try { maps = JSON.parse(text) } catch { throw invalid() }
  const validName = (key) => typeof key === 'string' && /^[\w. -]{1,96}$/.test(key) &&
    !['constructor', '__proto__', 'prototype'].includes(key)
  const record = (v) => v && typeof v === 'object' && !Array.isArray(v)
  if (!record(maps) || !Object.keys(maps).length || Object.keys(maps).length > 32) throw invalid()
  for (const [name, controls] of Object.entries(maps)) {
    if (!validName(name) || !record(controls) || !Object.keys(controls).length || Object.keys(controls).length > 128)
      throw invalid()
    for (const [key, v] of Object.entries(controls)) {
      if (!validName(key)) throw invalid()
      const entry = typeof v === 'number' ? { ccn: v } : v
      if (!record(entry) || Object.keys(entry).some((k) => !['ccn', 'min', 'max', 'exp'].includes(k))) throw invalid()
      const { ccn, min = 0, max = 1, exp = 1 } = entry
      if (!Number.isInteger(ccn) || ccn < 0 || ccn > 127 || ![min, max, exp].every(Number.isFinite) ||
          !Number.isFinite(max - min) || min === max || exp <= 0) throw invalid()
    }
  }
  return maps
}
