import { parser } from '@lezer/javascript'
import { sampleKey } from './sampleRegistry.js'
import { sampleURL } from './sampleMaps.js'

// Inventory selection literals without evaluating the program or requiring
// its rhythm, transforms or mix controls to fit the editable visual subset.
export function sampleReferences(source, locks, registry) {
  const values = []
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
    if (/^-?\d+(?:\.\d+)?$/.test(raw)) return raw
    if (node.name==='ArrayExpression') return fields(node).map(n=>literal(n,depth+1))
    if (node.name!=='ObjectExpression') throw Error()
    const result = Object.create(null)
    for (const prop of fields(node)) {
      const [key,colon,value,...extra] = fields(prop)
      if (prop.name!=='Property' || colon?.name!==':' || !value || extra.length) throw Error()
      const k = key.name==='PropertyDefinition' ? text(key) : literal(key,depth+1)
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
  function tokens(call) {
    if (!call) return [undefined]
    const [literal] = args(call)
    if (!literal || typeof literal!=='string' || literal.length>262144) throw Error()
    // Repetition counts and weights do not contribute selectors.
    const sequence = literal.replace(/[*@!/]\d+(?:\.\d+)?/g,' ').replace(/[\[\]<>{}~,]/g,' ')
    const items = new Set(sequence.split(/\s+/).filter(Boolean))
    if ([...items].some(item=>!/^[\w#.-]+(?::[\w.-]+){0,2}$/.test(item))) throw Error()
    return items
  }
  function inspect(sound) {
    const controls = new Map()
    function collect(call) {
      if (--budget<0) throw Error()
      const key = name(call)
      if (['bank','n','note','freq'].includes(key)) controls.set(key,call)
    }
    // Include leading n()/note() and subsequent controls, including an
    // enclosing stack(...).bank() that applies to several literal layers.
    for (let node=sound.firstChild?.firstChild; node?.name==='CallExpression'; node=node.firstChild?.firstChild)
      collect(node)
    for (let node=sound.parent; node && node.name!=='ExpressionStatement'; node=node.parent) {
      if (node.name==='CallExpression') collect(node)
      if (--budget<0) throw Error()
    }
    const sounds = tokens(sound), banks = tokens(controls.get('bank'))
    for (const soundToken of sounds) for (const bank of banks) {
      if (--budget<0) throw Error()
      const [s,suffix] = soundToken.split(':')
      if (!registry.has(sampleKey(s,bank))) continue
      const variants = controls.has('n') ? tokens(controls.get('n')) : [suffix]
      const frequencies = controls.has('freq')
      const pitches = tokens(controls.get(frequencies ? 'freq' : 'note'))
      for (const n of variants) for (const pitch of pitches) {
        if (--budget<0 || values.length>=4096) throw Error()
        const value = {s,bank,n}
        if (pitch!=null) value[frequencies?'freq':'note'] = Number.isFinite(+pitch) ? +pitch : pitch
        values.push(value)
      }
    }
  }
  if (source.length > 262144) return {values,uncertain:true}
  parser.parse(source).iterate({enter(ref) {
    if (ref.name!=='CallExpression' || budget<0) return
    const call = ref.node
    const key = name(call)
    try {
      if (key==='s' || key==='sound') inspect(call)
      if (key==='samples' && !registered(call)) uncertain = true
    } catch {
      uncertain = true
    }
  }})
  return {values,uncertain}
}
