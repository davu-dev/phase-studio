import { parser } from '@lezer/javascript'
import { sampleKey } from './sampleRegistry.js'
import { sampleURL } from './sampleMaps.js'

// These operations can change rhythm or playback, but keep the selected
// sound, variant, bank and pitch. Unknown transforms may rewrite any of them.
const preservesSelection = new Set([
  'stack','cat','slowcat','fastcat','timeCat','sequence','slow','fast','rev','early','late',
  'fit','slice','splice','striate','scrub','loopAt','loopat','loopAtCps','loopatcps',
  'speed','unit','begin','end','loop','loopBegin','loopEnd','loopb','loope','cut','scut','stackCut',
  'gain','amp','velocity','vel','pan','postgain','clip','legato','dur','duration',
  'attack','decay','sustain','release','att','dec','sus','rel','adsr',
  'room','size','delay','delaytime','delayfeedback','lpf','hpf','bpf','distort',
])

// Inventory selection literals without evaluating the program or requiring
// its rhythm, transforms or mix controls to fit the editable visual subset.
export function sampleReferences(source, locks, registry) {
  const layered = [...registry.values()].some(entry => entry.layered)
  const values = []
  const inspected = new Set()
  let uncertain = false, budget = 16384
  const text = node => source.slice(node.from,node.to)
  const name = call => {
    const callee = call.firstChild
    if (callee?.name==='VariableName') return text(callee)
    if (callee?.name==='MemberExpression' && callee.lastChild?.name==='PropertyName') return text(callee.lastChild)
  }
  function fields(container) {
    const nodes = []
    for (let node=container.firstChild; node; node=node.nextSibling) {
      if (--budget<0) throw Error()
      if (!['(',')','[',']','{','}',',','LineComment','BlockComment'].includes(node.name)) nodes.push(node)
    }
    return nodes
  }
  // Accept only literal data. Reject e.g. interpolation, getters, spreads,
  // computed properties and callbacks without running them.
  function literal(node,depth=0) {
    if (depth>5) throw Error()
    const raw = text(node)
    if (['String','TemplateString'].includes(node.name) && !node.firstChild && !raw.includes('\\'))
      return raw.slice(1,-1)
    if (/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) && Number.isFinite(+raw)) return +raw
    if (node.name==='ArrayExpression') return fields(node).map(n=>literal(n,depth+1))
    if (node.name!=='ObjectExpression') throw Error()
    const result = Object.create(null)
    for (const prop of fields(node)) {
      const [key,colon,value,...extra] = fields(prop)
      if (prop.name!=='Property' || colon?.name!==':' || !value || extra.length) throw Error()
      const k = ['PropertyDefinition','Number'].includes(key.name) ? text(key) : literal(key,depth+1)
      if (typeof k!=='string' || k==='__proto__' || Object.hasOwn(result,k)) throw Error()
      result[k] = literal(value,depth+1)
    }
    return result
  }
  function args(call) {
    return fields(call.getChild('ArgList')).map(n=>literal(n))
  }
  let inline
  function registered(call) {
    const [spec,base='',...extra] = args(call)
    if (!spec || extra.length || typeof base!=='string') return false
    let id
    if (typeof spec==='string') id = sampleURL(spec)
    else {
      inline ??= new Map(locks.sources.filter(s=>s.sourceId.startsWith('inline:')).map(s=>[JSON.stringify(s.map),s.sourceId]))
      id = inline.get(JSON.stringify(spec))
    }
    return locks.registrations.some(r=>r.sourceId===id && r.base===base)
  }
  function sequence(call) {
    const [node,...extra] = fields(call.getChild('ArgList'))
    const arg = literal(node)
    const value = typeof arg==='number' ? String(arg) : arg
    if (extra.length || !value || typeof value!=='string') throw Error()
    // Strudel leaves single-quoted strings intact, including spaces and
    // punctuation. Only mini-notation can introduce extra onsets or rests.
    if (text(node).startsWith("'")) {
      if (value.length > 256) throw Error()
      return {items:[value],single:true}
    }
    // With only one varying selector we need the possible values, not
    // a timeline. Never expand weights, subdivisions or repetitions.
    const grouped = /[\[\]<>{},*@!/]/.test(value)
    const items = value.replace(/[*@!/]\d+(?:\.\d+)?/g,' ').replace(/[\[\]<>{},]/g,' ')
      .trim().split(/\s+/)
    budget -= items.length
    if (budget<0 || items.some(item=>item.length>256 ||
        (item!=='~' && !/^[\w#.-]+(?::[\w.-]+){0,2}$/.test(item)))) throw Error()
    return {items,grouped}
  }
  const soundName = key => key==='s' || key==='sound'
  function inspect(sound) {
    // Read each setter in source order. A colon suffix writes n at that
    // point, so n(1).s("bd:0") and s("bd:0").n(1) have opposite outcomes.
    const chain = [sound]
    for (let node=sound.firstChild?.firstChild; node?.name==='CallExpression'; node=node.firstChild?.firstChild) {
      if (--budget<0) throw Error()
      chain.push(node)
    }
    chain.reverse()
    if (chain[0].firstChild?.name==='MemberExpression') uncertain = true
    for (let node=sound.parent; node && node.name!=='ExpressionStatement'; node=node.parent) {
      if (--budget<0) throw Error()
      if (node.name!=='CallExpression') continue
      if (soundName(name(node))) return // The last sound setter reads the whole chain.
      chain.push(node)
    }
    const selectors = []
    let transformed = false, cuts = 1
    for (const call of chain) {
      inspected.add(call.to)
      const key = name(call)==='vel' ? 'velocity' : name(call)
      if (key==='pure') {
        const [event,...extra] = args(call)
        if (extra.length || !event || typeof event!=='object' || Array.isArray(event)) throw Error()
        // Phase writes literal JS objects inside timeCat. Their s and
        // sound values are single selectors, not mini-notation sequences.
        const value = {}
        for (const k of ['s','sound','n','bank','note','freq','velocity']) {
          if (!(k in event)) continue
          const token = event[k]
          if (!Number.isFinite(token) && (typeof token!=='string' || token.length>256)) throw Error()
          value[k] = token
        }
        const selector = value.s ?? value.sound
        if (selector!=null) value.s = selector
        selectors.push({key,items:[value]})
        continue
      }
      if (key==='chop') {
        const [n,...extra] = args(call)
        if (extra.length || !['string','number'].includes(typeof n) || !/^[1-9]\d*$/.test(n)) throw Error()
        cuts *= +n
        continue
      }
      if (!soundName(key) && !(layered && key==='velocity') && !['bank','n','note','freq'].includes(key)) {
        if (!preservesSelection.has(key) || !selectors.length) uncertain = true
        transformed = true
        continue
      }
      const {items,grouped,single} = sequence(call)
      // Timing after arbitrary transforms, or between nested patterns,
      // cannot be inferred by pairing the text of their mini-notation.
      if (items.length>1 && (transformed || (selectors.length && (grouped || selectors[0].grouped)))) throw Error()
      selectors.push({key,items,grouped,single})
    }
    // Strudel takes onsets from the first pattern. Later controls sample
    // their own pattern there. Preserve rests and duplicate steps, which
    // both occupy time. Never form a product of independent token sets.
    // A chop can add onsets inside an existing step. Visit those only
    // where a later selector could change between the original onsets.
    const varying = selectors.slice(1).some(({items})=>items.length>1)
    const count = selectors[0].items.length * (varying ? cuts : 1)
    if (count>4096 || count*selectors.length>budget) throw Error()
    for (let i=0; i<count; i++) {
      const value = {}
      let rest = false
      for (const {key,items,single} of selectors) {
        if (--budget<0) throw Error()
        const token = items[Math.floor(i*items.length/count)]
        if (!single && token==='~') { rest = true; break }
        if (key==='pure') Object.assign(value,token)
        else if (single && soundName(key)) value.s = token
        else if (soundName(key)) {
          const [s,n] = token.split(':')
          value.s = s
          if (n!=null) value.n = n
        } else if (key==='note' || key==='freq' || key==='velocity') value[key] = Number.isFinite(+token) ? +token : token
        else value[key] = token
      }
      if (rest || value.s==null) continue
      // For literal selectors the sampler uses a suffix as a fallback,
      // after all explicit n controls have been applied.
      const [sound,suffix] = String(value.s).split(':')
      value.s = sound
      if (suffix != null) value.n ??= suffix
      if (!registry.has(sampleKey(value.s,value.bank))) continue
      if (values.length>=4096) throw Error()
      values.push(value)
    }
  }
  if (source.length > 262144) return {values,uncertain:true}
  parser.parse(source).iterate({enter(ref) {
    if (ref.name!=='CallExpression' || budget<0) return
    const call = ref.node
    const key = name(call)
    try {
      if (soundName(key) || key==='pure') inspect(call)
      if (key==='samples' && !registered(call)) uncertain = true
    } catch {
      uncertain = true
    }
  },leave(ref) {
    // A variable can feed either x.transpose(12) or transpose(12, x).
    // Uninspected calls have no selector chain to check against the pins.
    if (ref.name!=='CallExpression' || budget<0 || inspected.has(ref.to)) return
    const key = name(ref.node)
    if (!preservesSelection.has(key) && !['samples','setcpm','setcps'].includes(key)) uncertain = true
  }})
  return {values,uncertain}
}
