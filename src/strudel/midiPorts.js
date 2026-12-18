// Use the browser's order when it first reports a port. A disappearing
// device must never silently redirect its number to a different instrument.
export function chooseMidiPort(armed, request) {
  if (typeof request === 'number') return armed.find((row) => row.index === request)
  if (typeof request !== 'string' || !request) return
  const exact = armed.filter((row) => row.name === request)
  const matches = exact.length ? exact : armed.filter((row) => row.name?.includes(request))
  if (matches.length > 1) throw Error('Ambiguous MIDI port name. Choose a port number in Connections.')
  return matches[0]
}
