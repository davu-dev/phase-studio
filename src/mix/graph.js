import { effects } from '../synth.js'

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

export function createMixGraph(ctx, destination, tracks, { channels = 2, bpm = 120, outputTrack, outputReturn }) {
  const count = Math.max(2, channels)
  const fx = sharedReturns(ctx, destination, count, bpm)
  const strips = new Map()
  for (const [id, { channel, synth }] of tracks) {
    const output = ctx.createGain()
    channel.connect(output)
    if (!outputReturn && (!outputTrack || outputTrack === id)) output.connect(destination)
    strips.set(id, { channel, output, level: channel.gain.value, buses: synth.buses, links: new Map() })
  }
  function set(param, value, initial) {
    if (initial) param.value = value
    else param.setTargetAtTime(value, ctx.currentTime, .008)
  }
  function send(strip, kind, amount, initial) {
    if (!strip[kind]) {
      if (!amount) return
      const node = strip[kind] = ctx.createGain()
      node.gain.value = 0
      strip.output.connect(node).connect(fx.input(kind))
    }
    set(strip[kind].gain, amount, initial)
  }
  function duck(strip, key, depth, initial) {
    if (strip.key !== key) {
      if (strip.key) {
        strip.key.envelope.disconnect(strip.amount)
        strip.amount.disconnect()
      }
      strip.key = key
      if (key) {
        key.envelope ??= detector(ctx, key.channel, count)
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
  return {
    connectBuses,
    mix(levels, rows, initial = false) {
      for (const [id, strip] of strips) {
        if (Object.hasOwn(levels, id) && Number.isFinite(levels[id])) {
          strip.level = Math.max(0, Math.min(1, levels[id]))
          set(strip.channel.gain, strip.level, initial)
        }
      }
      for (const row of rows ?? []) {
        const strip = strips.get(row.id)
        if (!strip) continue
        // Isolate at the output, after the fader. Keep other strips alive
        // as keys and bus sources without leaking them into shared effects.
        if (!outputTrack || outputTrack === row.id) {
          if (!outputReturn || outputReturn === 'delay') send(strip, 'delaySend', row.delaySend ?? 0, initial)
          if (!outputReturn || outputReturn === 'reverb') send(strip, 'reverbSend', row.reverbSend ?? 0, initial)
        }
        duck(strip, strips.get(row.duckFrom), row.duckDepth ?? .7, initial)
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
      fx.close()
    },
  }
}
