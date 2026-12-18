import { sampleKey } from '../strudel/sampleRegistry.js'
import { sampleURL } from '../strudel/sampleMaps.js'
import { checkControls, controls, controlText, sampleContext, sampleControls } from './sample.js'
import { resolveVoice } from '../synthVoices.js'
import { parser } from '@lezer/javascript'
import { ticksPerCycle } from '../studio/time.js'

export const sf2VelocityMessage = 'SF2 velocity chooses a sample layer. Keep the original pattern or export audio.'
export const wavetableMessage = 'Wavetable position and modulation require the original pattern or an audio export.'

export const maxPhraseTicks = ticksPerCycle * 64
export const maxPhraseEvents = 1024
const maxCharacters = 262144
const selector = /^(?!_$)[a-z_][a-z0-9_]{0,95}$/
const tick = x => Number.isSafeInteger(x) && x >= 0 && x <= maxPhraseTicks
const plain = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype &&
  Object.keys(value).every(key => keys.includes(key))

export function checkPhrase(phrase, kind) {
  if (!plain(phrase, ['length', 'events', 'kit', 'steps', 'swing']) || !tick(phrase.length) || !phrase.length ||
      !Array.isArray(phrase.events) || phrase.events.length > maxPhraseEvents)
    throw Error('Use a phrase of 1–245760 ticks with up to 1024 events.')
  const notes = kind === 'notes' || phrase.events.some(e => e?.midi != null)
  if (notes && ('kit' in phrase || 'steps' in phrase || 'swing' in phrase)) throw Error('Only drums can use kit controls.')
  if ('kit' in phrase && (!Array.isArray(phrase.kit) || phrase.kit.length > maxPhraseEvents ||
      new Set(phrase.kit).size !== phrase.kit.length ||
      phrase.kit.some(s => typeof s !== 'string' || !selector.test(s) || s.startsWith('_'))))
    throw Error('Use distinct drum lane sounds.')
  if ('steps' in phrase && ![16, 32, 64].includes(phrase.steps)) throw Error('Use 16, 32 or 64 steps.')
  if ('swing' in phrase && (!Number.isFinite(phrase.swing) || phrase.swing < 0 || phrase.swing > 0.75))
    throw Error('Use swing from 0 to 75%.')
  for (const e of phrase.events) {
    if (!plain(e, ['tick', 'duration', 'midi', 'sound', 'velocity', 'chance', 'rolls', 'sample'])) throw Error('Invalid visual event fields.')
    if ('sample' in e) checkControls(e.sample)
    if ('chance' in e && (notes || !Number.isFinite(e.chance) || e.chance < 0 || e.chance > 1))
      throw Error('Use a drum chance from 0 to 1.')
    if ('rolls' in e && (notes || !Number.isInteger(e.rolls) || e.rolls < 1 || e.rolls > 8))
      throw Error('Use 1–8 strikes per hit.')
    if (!tick(e.tick) || !tick(e.duration) || !e.duration || e.tick + e.duration > phrase.length)
      throw Error('Use whole ticks and a positive duration inside the phrase.')
    if ('midi' in e && (!Number.isInteger(e.midi) || e.midi < 0 || e.midi > 127 || kind === 'drums'))
      throw Error('Use MIDI 0–127 for notes only.')
    if (kind === 'notes' && !('midi' in e)) throw Error('A note needs a MIDI pitch.')
    if (typeof e.sound !== 'string' || !selector.test(e.sound)) throw Error('Invalid sound selector.')
    // In drum sequences an initial underscore can lengthen a preceding
    // token, including the generated rest before an off-beat hit.
    if (e.midi == null && e.sound.startsWith('_'))
      throw Error('Drum selector “' + e.sound + '” cannot start with an underscore.')
    if (!Number.isFinite(e.velocity) || e.velocity < 0 || e.velocity > 1) throw Error('Use gain from 0 to 1.')
  }
  return phrase
}

export function phraseKind(phrase) {
  const notes = phrase.events.some(e => e.midi != null)
  if (notes && phrase.events.some(e => e.midi == null)) throw Error('Separate notes and drums into different patterns.')
  return notes ? 'notes' : 'drums'
}

export function pitch(value) {
  if (typeof value === 'number') return value
  if (typeof value !== 'string') throw Error('Expected a literal note.')
  if (/^\d+$/.test(value)) return Number(value)
  const match = /^([a-g])([#b]?)(-?\d+)?$/i.exec(value)
  if (!match) throw Error('Unsupported pitch “' + value + '”.')
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[match[1].toLowerCase()]
  return 12 * (Number(match[3] ?? 3) + 1) + base + (match[2] === '#' ? 1 : match[2] ? -1 : 0)
}

export function advancedPhrase(phrase) {
  return !!phrase.swing || phrase.events.some(e => e.chance < 1 || e.rolls > 1)
}

// Each lane has its own weighted rhythm. This also handles chords with
// unequal gates, arbitrary tick offsets and non-power-of-two subdivisions.
export function printPhrase(phrase, samplers) {
  checkPhrase(phrase)
  phraseKind(phrase)
  const { length, events } = phrase
  const step = ticksPerCycle / (phrase.steps ?? 16)
  const lines = events.map(({ tick, duration, midi, velocity, sound, sample, chance = 1, rolls = 1 }) => {
    // Keep unswung edit positions intact. Shorten the swung gate so rolls
    // finish before the next regular step, including at a phrase boundary.
    if (phrase.swing && tick % (2 * step) === step) {
      const delay = Math.min(length - tick - 1, Math.round(step * phrase.swing))
      tick += delay
      duration = Math.max(1, duration - delay)
    }
    const tail = length - tick - duration
    const token = (tick ? '~@' + tick + ' ' : '') + (midi ?? sound) + '@' + duration + (tail ? ' ~@' + tail : '')
    const layer = midi == null ? 's("' + token + '")' : 'note("' + token + '").s("' + sound + '")'
    // For mapped notes velocity selects the recording. Default to unity
    // gain for hand-drawn notes so the visual level stays unchanged.
    const keyed = midi != null && !sample?.bank && samplers?.get?.(sound)?.keymap?.length
    const level = keyed || sample?.gain != null
      ? '.gain(' + (sample?.gain ?? 1) + ').velocity(' + velocity + ')' : '.gain(' + velocity + ')'
    return layer + controlText(sample) + level +
      (chance < 1 ? '.degradeBy(' + (1 - chance) + ')' : '') +
      (rolls > 1 ? '.ply(' + rolls + ')' : '')
  })
  const code = !lines.length ? 's("~")' : lines.length === 1 ? lines[0] : 'stack(\n  ' + lines.join(',\n  ') + '\n)'
  return length === ticksPerCycle ? code : code + '.slow(' + length + '/' + ticksPerCycle + ')'
}

export const patternCode = (pattern, samplers) => pattern.kind === 'code' ? pattern.source : printPhrase(pattern.phrase, samplers)

function unsupported(text) {
  throw Error('Unsupported syntax “' + text.slice(0, 48) + '”.')
}

function children(node) {
  const nodes = []
  for (let n = node.firstChild; n; n = n.nextSibling)
    if (!['LineComment', 'BlockComment'].includes(n.name)) nodes.push(n)
  return nodes
}

// Parse a deliberately small mini-notation grammar. Keep weights symbolic
// until the final phrase length is known. Bound expansion before allocating.
function sequence(text, length, emit) {
  // Strudel can interpret a separated or zero-prefixed weight as an
  // additional note. Check spacing before discarding whitespace.
  const separated = text.match(/[@*]\s+\d*/)
  if (separated) unsupported(separated[0])
  const gluedRest = text.match(/[a-zA-Z0-9_#~-]~|~[a-zA-Z0-9_#~-]/)
  if (gluedRest) unsupported(gluedRest[0])
  if (/\s:|:\s/.test(text)) unsupported('separated colon')
  const tokens = text.match(/[a-zA-Z0-9_#-]+(?::[a-zA-Z0-9_.-]+){0,2}|[^\s]/g) ?? []
  let i = 0, budget = 16384
  function group(depth) {
    if (depth > 12) unsupported('deeply nested subdivisions')
    const layers = [[]]
    while (i < tokens.length && tokens[i] !== ']') {
      const token = tokens[i++]
      if (token === ',') {
        layers.push([])
        continue
      }
      let value = token
      if (token === '[') {
        value = group(depth + 1)
        if (tokens[i++] !== ']') unsupported('unclosed [')
      } else if (token !== '~' && !/^[a-zA-Z0-9_#-]+(?::[a-zA-Z0-9_.-]+){0,2}$/.test(token)) unsupported(token)
      const item = { value, weight: 1, count: 1 }
      if (tokens[i] === '*' || tokens[i] === '@') {
        const op = tokens[i++], n = tokens[i++]
        if (!/^[1-9]\d*$/.test(n) || !tick(+n) || (op === '*' && +n > maxPhraseEvents))
          unsupported(op + n)
        item[op === '*' ? 'count' : 'weight'] = +n
      }
      layers.at(-1).push(item)
    }
    if (layers.some(layer => !layer.length)) unsupported('empty sequence')
    return layers
  }
  function visit(layers, start, width) {
    for (const layer of layers) {
      const total = layer.reduce((sum, item) => sum + item.weight, 0)
      let position = start
      for (const { value, weight, count } of layer) {
        const duration = width * weight / total / count
        if (!Number.isInteger(duration)) unsupported('fractional ticks')
        for (let k = 0; k < count; k++) {
          if (--budget < 0) unsupported('too many subdivisions')
          if (Array.isArray(value)) visit(value, position, duration)
          else if (value !== '~') emit(value, position, duration)
          position += duration
        }
      }
    }
  }
  const layers = group(0)
  if (i !== tokens.length) unsupported(tokens[i])
  visit(layers, 0, length)
}

export function readPhrase(text, patches = [], song, context) {
  try {
    if (typeof text !== 'string' || text.length > maxCharacters) throw Error('Use up to 262144 characters.')
    const {registry,local} = context ?? sampleContext(song)
    // A newly imported bank can be available before its first pin.
    const layered = new Set(song?.samplePacks?.folders
      ?.filter(folder => folder.map._soundfont?.layered).map(folder => sampleKey(folder.name)))
    // Only skip a literal setup already present in the verified song.
    // The original file, including registration code, stays untouched.
    if (registry.size) text = text.replace(/^\s*samples\(\s*'([^'\\]+)'\s*\)\s*(?:;|\n)/, (line,spec) =>
      song.sampleLocks.registrations.some(r=>r.sourceId === sampleURL(spec) && !r.base) ? '' : line)
    const tree = parser.parse(text)
    const raw = node => text.slice(node.from, node.to)
    tree.iterate({ enter(node) {
      if (node.type.isError) throw Error('Syntax error at character ' + (node.from + 1) + '.')
    } })
    const statements = children(tree.topNode)
    let [statement] = statements
    if (statement?.name === 'LabeledStatement') {
      const [label, , body] = children(statement)
      if (raw(label) !== '$') unsupported(raw(label))
      statement = body
    }
    if (statements.length !== 1 || statement.name !== 'ExpressionStatement')
      unsupported(statements[1] ? raw(statements[1]) : text || 'empty file')
    function literal(node) {
      if (['String', 'TemplateString'].includes(node.name) && !node.firstChild && !raw(node).includes('\\')) return raw(node).slice(1, -1)
      unsupported(raw(node))
    }
    function patternLiteral(node) {
      const value = literal(node)
      // Single quotes name one pitch or selector. Only mini-notation
      // in double quotes or backticks can expand to multiple events.
      if (raw(node).startsWith("'") && !/^[\w#-]+(?::[\w.-]+){0,2}$/.test(value)) unsupported(raw(node))
      return value
    }
    function number(node) {
      if (node.name === 'UnaryExpression' && /^-(?:\d*\.)?\d+(?:e[+-]?\d+)?$/i.test(raw(node))) return +raw(node)
      if (node.name === 'Number' && /^(?:0|[1-9]\d*)?(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw(node))) return +raw(node)
      unsupported(raw(node))
    }
    function variant(value) {
      if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return +value
      if (/^[A-Za-z][\w-]*$/.test(value)) return value
      unsupported(value)
    }
    const phrase = { length: ticksPerCycle, events: [] }
    function parse(node, settings = {}, depth = 0) {
      if (depth > 32 || node.name !== 'CallExpression') unsupported(raw(node))
      const [callee, list] = children(node)
      const args = children(list).slice(1, -1).filter(n => n.name !== ',')
      const name = raw(callee)
      if (name === 'stack' && args.length) {
        for (const arg of args) parse(arg, settings, depth + 1)
        return
      }
      if (args.length !== 1) unsupported(name)
      const [arg] = args
      if (callee.name === 'MemberExpression') {
        const [target, dot, method] = children(callee)
        if (dot.name !== '.' || method.name !== 'PropertyName') unsupported(name)
        const op = raw(method)
        if (op.startsWith('wt')) throw Error(wavetableMessage)
        const options = { ...settings }
        if (op === 'slow' && !depth) {
          if (arg.name === 'BinaryExpression') {
            const [top, slash, bottom] = children(arg)
            if (raw(slash) !== '/' || number(bottom) !== ticksPerCycle) unsupported(raw(arg))
            phrase.length = number(top)
          } else phrase.length *= number(arg)
        } else if (['s', 'sound'].includes(op) && !settings.sound) {
          options.sound = patternLiteral(arg)
          if (!selector.test(options.sound.split(':')[0].toLowerCase())) unsupported(raw(arg))
        } else if (controls.includes(op) && op!=='clip' && settings[op]==null) {
          const v = ['String','TemplateString'].includes(arg.name) ? literal(arg) : number(arg)
          options[op] = op==='n' ? variant(v) : v
        } else if (['gain', 'velocity'].includes(op) && settings[op] == null) {
          options[op] = number(arg)
          if (options[op] > (op === 'gain' ? 4 : 1)) unsupported(raw(arg) + ' ' + op)
        } else if (['dur', 'duration', 'clip'].includes(op) && settings.gate == null) {
          if (phrase.length !== ticksPerCycle && op !== 'clip') unsupported(op + ' with slow')
          options.gate = number(arg)
          options.relative = op === 'clip'
        } else unsupported('.' + op)
        parse(target, options, depth + 1)
        return
      }
      const pitched = name === 'note' || name === 'n'
      if (!pitched && (!['s', 'sound'].includes(name) || settings.sound)) unsupported(name)
      const mini = pitched && ['Number','UnaryExpression'].includes(arg.name) ? String(number(arg)) : patternLiteral(arg)
      sequence(mini, phrase.length, (token, tick, duration) => {
        if (phrase.events.length >= maxPhraseEvents) unsupported('more than 1024 events')
        const [rawSound,n,gain,...extra] = (settings.sound ?? (pitched ? 'triangle' : token)).split(':')
        const key = sampleKey(rawSound,settings.bank)
        const sound = registry.has(key) ? sampleKey(rawSound) : rawSound
        const remote = registry.has(key)
        const mapped = name === 'note' && !remote && local.get(key)?.keymap?.length
        if (settings.velocity != null && (remote ? registry.get(key).layered : layered.has(key)))
          throw Error(sf2VelocityMessage)
        if (!mapped && settings.gain > 1) unsupported(settings.gain + ' gain')
        if (!mapped && settings.gain != null && settings.velocity != null) unsupported('combined gain and velocity')
        if (remote || local.has(key)) {
          const sample = sampleControls(settings)
          if (extra.length || (name==='n' && n!=null) || (sample.n!=null && (name==='n' || n!=null)))
            unsupported('conflicting variants')
          if (name==='n' || n!=null) sample.n = variant(n ?? token)
          if (gain!=null && (!/^(?:0|1|0?\.\d+)$/.test(gain) || settings.gain!=null)) unsupported('gain')
          if (settings.gate!=null) {
            if (!settings.relative) unsupported('absolute sample gate')
            sample.clip = settings.gate
          }
          const base = settings.gain ?? (gain!=null ? +gain : remote || mapped ? .8 : 1)
          if (mapped) sample.gain = base
          const velocity = (mapped ? 1 : base) * (settings.velocity ?? 1)
          const event = {tick,duration,velocity,sound,sample}
          if (name==='note') event.midi = pitch(token)
          phrase.events.push(event)
          return
        }
        if (n!=null || controls.some(k=>settings[k]!=null)) unsupported('unregistered sample '+sound)
        if (settings.gate != null || name === 'n') {
          const voice = resolveVoice(pitched && name === 'note' ? { note: token } : {}, sound,
            patches.some(p => p.slug === sound))
          if (voice?.drum) unsupported(name === 'n' ? 'indexed drum ' + sound : 'drum gate on ' + sound)
          if (settings.gate != null) duration = settings.gate * (settings.relative ? duration : ticksPerCycle)
        }
        const event = { tick, duration, velocity: settings.velocity ?? settings.gain ?? 1, sound }
        if (pitched) event.midi = pitch(token)
        phrase.events.push(event)
      })
    }
    parse(children(statement)[0])
    checkPhrase(phrase, phraseKind(phrase))
    return { ok: true, phrase }
  } catch (error) {
    return { ok: false, reason: error.message }
  }
}
