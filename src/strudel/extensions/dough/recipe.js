// Accept only oscillator events. Never concatenate raw values into the
// slash-delimited command protocol (event_input in dough.h is 1,024 bytes).
const sounds = new Set([
  'sine','triangle','tri','saw','sawtooth','zaw','zawtooth','square','pulse','pulze','zquare','white','pink','brown',
])
const controls = {
  attack:60, decay:60, sustain:1, release:60, pw:1, cutoff:48000, resonance:10, lpattack:60, lpdecay:60,
  lpsustain:1, lprelease:60, lpenv:12, hcutoff:48000, bandf:48000, bandq:10,
  phaserrate:100, phaserdepth:1, phasersweep:16, phasercenter:20000, vib:100, vibmod:48,
  fmi:100, fmh:100, penv:48, crush:32, coarse:256, distort:32, distortvol:16, speed:16,
}

export function doughRecipe(value,frequency) {
  const sound = value.s ?? value.sound ?? 'triangle'
  if (!sounds.has(sound)) throw Error('Unavailable Dough oscillator “' + sound + '”. Use sine, triangle, saw, pulse or noise.')
  const params = {s:sound, freq:value.note == null && value.freq == null ? 330 : frequency}
  for (const field of Object.keys(controls)) if (value[field] != null) params[field] = Number(value[field])
  return {version:1,kind:'dough',params}
}

export function doughEvent(recipe, seconds) {
  const {params} = recipe
  if (recipe.version !== 1 || recipe.kind !== 'dough' || Object.keys(recipe).length !== 3 ||
      !params || Object.getPrototypeOf(params) !== Object.prototype || !sounds.has(params.s) ||
      !Number.isFinite(params.freq) || params.freq <= 0 || params.freq > 48000 ||
      !Number.isFinite(seconds) || seconds <= 0 || seconds + (params.release ?? 0) > 30)
    throw Error('Use a Dough oscillator with a gate and release of up to 30 seconds.')
  let text = 'dough/play/s/' + params.s + '/freq/' + params.freq.toFixed(6) + '/duration/' + seconds.toFixed(6)
  for (const [key,value] of Object.entries(params)) {
    if (key === 's' || key === 'freq') continue
    if (!Object.hasOwn(controls,key) || !Number.isFinite(value) || Math.abs(value) > controls[key] ||
        (value < 0 && !['lpenv','penv','speed'].includes(key))) throw Error('Invalid Dough oscillator control “' + key + '”.')
    text += '/' + key + '/' + value.toFixed(6)
  }
  if (text.length > 1000) throw Error('Reduce the number of simultaneous Dough controls.')
  return text + '\0'
}
