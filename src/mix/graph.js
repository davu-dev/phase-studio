import { returns } from './returns.js'
import { effects } from '../synth.js'
import { channelRack, peakProbe, automationWindows, scheduleLane } from './strip.js'
import { mixParameters } from './automation.js'

// One shared room and echo line per stereo pair. Keep surround exports
// discrete all the way through the stereo-only convolver and filters.
function sharedReturns(ctx, destination, count, bpm) {
  const pairs = []
  const inputs = new Map()
  function rack(pair) {
    if (pairs[pair]) return pairs[pair]
    let output = destination
    if (count > 2) {
      output = ctx.createChannelSplitter(2)
      const merger = ctx.createChannelMerger(count)
      output.connect(merger, 0, pair * 2)
      output.connect(merger, 1, pair * 2 + 1)
      merger.connect(destination)
    }
    pairs[pair] = effects(ctx, output)
    return pairs[pair]
  }
  return {
    input(kind) {
      if (inputs.has(kind)) return inputs.get(kind)
      const input = count > 2 ? ctx.createChannelSplitter(count) : ctx.createGain()
      for (let i = 0; i < count; i += 2) {
        let send = input
        if (count > 2) {
          send = ctx.createChannelMerger(2)
          input.connect(send, i, 0)
          input.connect(send, i + 1, 1)
        }
        const fx = rack(i / 2)
        send.connect(kind === 'delaySend' ? fx.delay({}, bpm / 240) : fx.reverb())
      }
      inputs.set(kind, input)
      return input
    },
    close() {
      for (const input of inputs.values()) input.disconnect()
      for (const fx of pairs) fx.close()
    },
  }
}

// Rectify before summing so opposite stereo phases cannot cancel. Follow
// the post-fader signal (including audio clips) on the audio clock, ahead
// of the duck gain. Saturate the envelope to keep attenuation within depth.
function detector(ctx, key, count) {
  const abs = ctx.createWaveShaper()
  abs.curve = Float32Array.of(1, 0, 1)
  const split = ctx.createChannelSplitter(count)
  const sum = ctx.createGain()
  sum.gain.value = 7
  key.connect(abs).connect(split)
  for (let i = 0; i < count; i++) split.connect(sum, i)
  const follower = ctx.createBiquadFilter()
  follower.type = 'lowpass'
  follower.frequency.value = 10
  follower.Q.value = -6.1
  const limit = ctx.createWaveShaper()
  limit.curve = Float32Array.of(0, 0, 1)
  sum.connect(follower).connect(limit)
  return limit
}

export function createMixGraph(ctx, destination, tracks, {
  channels = 2, bpm = 120, outputTrack, outputReturn, buses=[], master={id:'master'},
  lanes=[], rawTrack, stems,
}) {
  const count = Math.max(2, channels)
  const print = new Map(), outputs = new Map(), meters = new Map()
  if (stems) {
    const merger = ctx.createChannelMerger(stems.length*2)
    merger.connect(destination)
    stems.forEach(({id},i)=>{
      const tap = ctx.createGain(), split=ctx.createChannelSplitter(2)
      tap.channelCount=2
      tap.channelCountMode='explicit'
      tap.gain.value=master.muted ? 0 : master.volume??1
      tap.connect(split)
      split.connect(merger,0,i*2)
      split.connect(merger,1,i*2+1)
      print.set(id,tap)
    })
  }
  function output(row) {
    const rack=channelRack(ctx,count)
    const sink=print.get(row.id) ?? (row.id==='master' ? destination : outputs.get('master').input)
    rack.output.connect(sink)
    meters.set(row.id,peakProbe(ctx,rack.output))
    outputs.set(row.id,rack)
    return rack
  }
  const main=output(master)
  for(const group of buses) output(group)
  // Give each shared wet signal its own post-effect processing. Keep the
  // stem print destination separate from the dry path and process all pairs.
  const wet = returns.map(({id,field,send})=>{
    const rack=channelRack(ctx,count)
    rack.output.connect(print.get(null) ?? main.input)
    meters.set(id,peakProbe(ctx,rack.output))
    return {field,send,rack,fx:sharedReturns(ctx,rack.input,count,bpm)}
  })
  const strips = new Map()
  for (const [id, { channel, synth }] of tracks) {
    const output=ctx.createGain(), trigger=ctx.createGain(),fader=ctx.createGain()
    fader.gain.value=channel.gain.value
    channel.gain.value=1
    const automation=lanes.filter(l=>l.targetId===id && Object.hasOwn(mixParameters,l.parameter))
    const rack=channelRack(ctx,count,automation)
    if(rawTrack===id) {
      channel.connect(destination)
    } else channel.connect(rack.input)
    rack.output.connect(fader).connect(trigger).connect(output)
    meters.set(id,peakProbe(ctx,output))
    strips.set(id, { channel, output, rack, fader, trigger, automation, level:fader.gain.value, buses:synth.buses, links:new Map() })
  }
  function set(param, value, initial) {
    if (initial) param.value = value
    else param.setTargetAtTime(value, ctx.currentTime, .008)
  }
  function send(strip, kind, amount, initial) {
    const name=kind==='delaySend'?'mixDelay':'mixReverb'
    if (!strip[kind]) {
      if (!amount && !strip.rack.automated(name)) return
      const node = strip[kind] = ctx.createGain()
      node.gain.value = 0
      if(!strip.sendBus) {
        strip.sendBus=strip.output.connect(ctx.createGain())
        strip.sendBus.gain.value=strip.sendLevel??1
      }
      strip.sendBus.connect(node).connect(wet.find(r=>r.send===kind).fx.input(kind))
      strip.rack.bind(name,node.gain)
    }
    if (!strip.rack.automated(name)) set(strip[kind].gain, amount, initial)
  }
  function duck(strip, key, depth, initial) {
    if (strip.key !== key) {
      if (strip.key) {
        strip.key.envelope.disconnect(strip.amount)
        strip.amount.disconnect()
      }
      strip.key = key
      if (key) {
        key.envelope ??= detector(ctx, key.fader, count)
        strip.amount = ctx.createGain()
        strip.amount.gain.value = 0
        key.envelope.connect(strip.amount).connect(strip.output.gain)
      }
    }
    if (key) set(strip.amount.gain, -depth, initial)
  }
  function unlink(strip) {
    for (const [number, level] of strip.links) {
      strip.source.buses[number].disconnect(level)
      level.disconnect()
    }
    strip.links.clear()
  }
  // SuperDough creates numbered buses lazily, sometimes many windows
  // apart. Wire each matching pair exactly once after scheduling a batch.
  function connectBuses() {
    for (const strip of strips.values()) {
      const source = strip.source
      if (!source?.buses) continue
      for (const [number, node] of Object.entries(strip.buses)) {
        if (strip.links.has(number) || !source.buses[number]) continue
        const level = ctx.createGain()
        level.gain.value = source.level
        source.buses[number].connect(level).connect(node)
        strip.links.set(number, level)
      }
    }
  }
  let upcoming=[]
  function resumeLane(strip,lane,windows,origin) {
    if(strip.rack.writing.has(lane.parameter)) return
    for(const param of strip.rack.params.get(lane.parameter)??[])
      scheduleLane(param,lane.points,windows,origin)
  }
  function configure(strip,row,initial) {
    strip.row=row
    const built=strip.rack.update(row,initial)
    if (built && !initial) for(const lane of strip.automation) {
      if(!['mixPan','mixFilter'].includes(lane.parameter)) continue
      for(const {windows,origin} of upcoming) resumeLane(strip,lane,windows,origin)
    }
  }
  return {
    connectBuses,
    peak: id=>typeof id==='object'&&id ? meters.get(id.id)?.(id.side)??0 : meters.get(id)?.()??0,
    // Only tap a channel when requested. The analyser has no outgoing
    // connection and cannot double the channel in playback or renders.
    analyse(id) {
      const strip = strips.get(id)
      if (!strip) return null
      if (!strip.analyser) {
        strip.analyser = ctx.createAnalyser()
        strip.analyser.fftSize = 2048
        strip.output.connect(strip.analyser)
      }
      return strip.analyser
    },
    write(id,name,value) {
      const strip=strips.get(id)
      if(!strip?.row || !Object.hasOwn(mixParameters,name)) return
      const {rack,row}=strip
      if(value==null&&!rack.writing.has(name)) return
      if(value==null) rack.writing.delete(name)
      else rack.writing.set(name,value)
      const kind=name==='mixDelay'?'delaySend':name==='mixReverb'?'reverbSend':null
      configure(strip,row,false)
      if(kind) send(strip,kind,row[kind]??0,false)
      const lane=strip.automation.find(l=>l.parameter===name)
      for(const param of rack.params.get(name)??[]) {
        param.cancelScheduledValues(ctx.currentTime)
        if (value!=null) param.setTargetAtTime(value,ctx.currentTime,.005)
        else if (!lane) param.setTargetAtTime(kind?row[kind]??0:name==='mixVolume'?1:row.pan??0,ctx.currentTime,.005)
      }
      if(value==null && lane) for(const {windows,origin} of upcoming) resumeLane(strip,lane,windows,origin)
    },
    schedule(events,origin,plan,from,until) {
      let windows
      for(const strip of strips.values()) {
        if(strip.automation.length && plan && until>from) {
          if(!windows) {
            windows=automationWindows(plan,from,until)
            if(typeof ctx.startRendering!=='function') upcoming=[...upcoming.slice(-1),{windows,origin}]
          }
          for(const lane of strip.automation) resumeLane(strip,lane,windows,origin)
        }
        if (!strip.triggerKey || !strip.triggerKey.level) continue
        for(const event of events) {
          if(event.trackId!==strip.triggerId || event.silent || event.elapsed || event.volume!=null || event.chokeOnly ||
            event.value?.gain===0 || event.value?.velocity===0) continue
          const t=origin+event.start
          if(t<ctx.currentTime-.06) continue
          const gain=strip.trigger.gain
          gain.setValueAtTime(1-strip.depth,t)
          gain.setTargetAtTime(1,t+.025,.065)
        }
      }
    },
    mix(levels, rows, initial = false, groups=buses, masterRow=master) {
      for (const {rack,field} of wet) {
        const row=masterRow[field]??{}
        rack.update(row,initial)
        set(rack.output.gain,row.muted ? 0 : row.volume??1,initial)
      }
      for (const row of [masterRow,...groups]) {
        const rack=outputs.get(row.id)??output(row)
        rack.update(row,initial)
        set(rack.output.gain,row.muted ? 0 : row.volume??1,initial)
      }
      for (const [id, strip] of strips) {
        if (Object.hasOwn(levels, id) && Number.isFinite(levels[id])) {
          strip.level = Math.max(0, Math.min(1, levels[id]))
          set(strip.fader.gain, strip.level, initial)
        }
      }
      for (const row of rows ?? []) {
        const strip = strips.get(row.id)
        if (!strip) continue
        configure(strip,row,initial)
        const target=print.get(row.id) ?? (outputs.get(row.outputId)??main).input
        if (!rawTrack && !outputReturn && (!outputTrack || outputTrack===row.id) && strip.target!==target) {
          if(strip.target) strip.output.disconnect(strip.target)
          strip.output.connect(target)
          strip.target=target
        }
        // Isolate at the output, after the fader. Keep other strips alive
        // as keys and bus sources without leaking them into shared effects.
        if (!rawTrack && (!outputTrack || outputTrack === row.id)) {
          if (!outputReturn || outputReturn === 'delay') send(strip, 'delaySend', row.delaySend ?? 0, initial)
          if (!outputReturn || outputReturn === 'reverb') send(strip, 'reverbSend', row.reverbSend ?? 0, initial)
          const group=groups.find(b=>b.id===row.outputId)
          strip.sendLevel=group?.muted?0:group?.volume??1
          if(strip.sendBus) set(strip.sendBus.gain,strip.sendLevel,initial)
        }
        const trigger=row.duckMode==='trigger'
        const key=trigger?row.duckFrom:null
        if(!initial && key!==strip.triggerId) {
          strip.trigger.gain.cancelScheduledValues(ctx.currentTime)
          set(strip.trigger.gain,1,false)
        }
        strip.triggerId=key
        strip.triggerKey=strips.get(strip.triggerId)
        strip.depth=row.duckDepth??.7
        duck(strip, trigger?null:strips.get(row.duckFrom), strip.depth, initial)
        const source = strips.get(row.busFrom)
        if (strip.source !== source) {
          unlink(strip)
          strip.source = source
        }
      }
      for (const strip of strips.values()) {
        for (const level of strip.links.values()) set(level.gain, strip.source.level, initial)
      }
      connectBuses()
    },
    close() {
      for (const strip of strips.values()) {
        // SuperDough may already have disconnected its own bus outputs.
        for (const link of strip.links.values()) link.disconnect()
        strip.channel.disconnect()
        strip.output.disconnect()
      }
      for(const {fx,rack} of wet) {fx.close();rack.output.disconnect()}
      for (const rack of outputs.values()) rack.output.disconnect()
    },
  }
}
