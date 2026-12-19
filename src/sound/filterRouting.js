import { oscillatorFields } from '../synthPatches.js'
import { rack } from '../workshop/rack.js'

const isSecond = fx => ['lowpass', 'highpass', 'bandpass'].includes(fx.type)
const choice = (patch, key) => (key.startsWith('osc') ? patch[key]?.route : patch[key + 'Route']) ?? 'serial'

// Two streams up to the first rack filter keep earlier effects in order.
// Each stream has its own filtered and unfiltered inlet. All later inserts
// see the sum exactly once. Ordinary, serial notes use the old single path.
export function filterRouting(ctx, serial, patch, held, gain) {
  if (!held && ![...oscillatorFields,'sub','noise'].some(k => choice(patch,k) !== 'serial')) return
  const items = patch.design?.rack ?? []
  const index = items.findIndex(isSecond)
  const second = index >= 0 ? items[index] : null
  let active = !!second?.enabled
  const split = held || active
  const filter2 = gain(ctx, 1)
  const filter1 = split ? gain(ctx, 1) : serial
  const bypass = split ? gain(ctx, 1) : filter2
  const paths = { serial, filter1, filter2, bypass }
  const inputs = new Map()
  function select(entry, name, initial) {
    if (entry.name === name && entry.active === active) return
    entry.name = name
    entry.active = active
    // Without F2, collapse its two paths before shared saturation. This
    // also keeps held previews and scheduled notes sonically identical.
    const first = active ? 'filter1' : 'serial'
    const direct = active ? 'bypass' : 'filter2'
    const path = name === 'filter1' ? first : name === 'bypass' ? direct : name
    const weights = name === 'parallel' ? { [first]:.5, filter2:.5 } : { [path]:1 }
    for (const [key, output] of Object.entries(paths)) {
      const value = weights[key] ?? 0
      if (!entry.sends[key] && value) {
        const send = entry.sends[key] = gain(ctx, initial ? value : 0)
        entry.node.connect(send).connect(output)
      }
      if (!initial) entry.sends[key]?.gain.setTargetAtTime(value, ctx.currentTime, .006)
    }
  }
  return {
    filter1, filter2, bypass, split,
    input(key) {
      if (inputs.has(key)) return inputs.get(key).node
      const name = choice(patch,key)
      if (!held && name !== 'parallel') return paths[name]
      const entry = {node:gain(ctx,1), sends:{}}
      select(entry, name, true)
      inputs.set(key,entry)
      return entry.node
    },
    update(next) {
      patch = next
      active = !!next.design?.rack.find(isSecond)?.enabled
      for (const [key, entry] of inputs) select(entry,choice(next,key),false)
    },
    finish(first, other, source, route, updates) {
      const before = index < 0 ? items : items.slice(0,index)
      const after = index < 0 ? [] : items.slice(index+1)
      const input = rack(ctx,first,before,source,route)
      const pass = rack(ctx,other,before,source,route)
      const out = gain(ctx,1)
      if (held) {
        // A dormant filter lets a note already under the fingers respond
        // to enabling Filter 2 for the first time, without a retrigger.
        const fx = second ?? { type:'lowpass', frequency:2800, Q:.8, mix:1, enabled:false }
        const wet = gain(ctx,fx.enabled ? 1 : 0), dry = gain(ctx,fx.enabled ? 0 : 1)
        const connect = second ? route : undefined
        const onFilter = (node, mix, complement) => {
          updates.push(next => {
            const edit = next.design?.rack.find(isSecond)
            const now = ctx.currentTime
            const smooth = (p,v) => p.setTargetAtTime(v,now,.009)
            smooth(wet.gain,edit?.enabled ? 1 : 0)
            smooth(dry.gain,edit?.enabled ? 0 : 1)
            if (!edit) return
            node.type = edit.type
            smooth(node.frequency,edit.frequency)
            smooth(node.Q,edit.Q)
            smooth(mix,edit.mix)
            smooth(complement,1-edit.mix)
          })
        }
        rack(ctx,input,[{...fx,enabled:true}],source,connect,onFilter).connect(wet).connect(out)
        input.connect(dry).connect(out)
      } else rack(ctx,input,[second],source,route).connect(out)
      pass.connect(out)
      return rack(ctx,out,after,source,route)
    },
  }
}
