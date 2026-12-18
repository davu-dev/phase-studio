/*
superdough.mjs - <short description TODO>
Copyright (C) 2022 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/superdough/superdough.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { FeedbackDelayNode } from './feedbackdelay.mjs';
import { createReverb } from './reverb.mjs';
import { VowelNode } from './vowel.mjs';
import { clamp, nanFallback, _mod, cycleToSeconds, pickAndRename } from './util.mjs';
import { getNodeFromPool } from './nodePools.mjs';
import {
  createFilter,
  effectSend,
  gainNode,
  getCompressor,
  getDistortion,
  getLfo,
  getWorklet,
  releaseAudioNode,
  webAudioTimeout,
} from './helpers.mjs';
import { connectLFO, connectEnvelope, connectBusModulator } from './modulators.mjs';
import { getAudioContext, getSuperdoughAudioController } from './audioContext.mjs';
export { getSuperdoughAudioController };

export const soundMap = new Map();
const getSound = s => soundMap.get(s);

export function registerSound(key, onTrigger, data = {}) {
  key = key.toLowerCase().replace(/\s+/g, '_');
  soundMap.set(key, { onTrigger, data });
}

const applyGainCurve = value => value;

const defaults = {
  s: 'triangle',
  gain: 0.8,
  postgain: 1,
  density: '.03',
  channels: [1, 2],
  phaserdepth: 0.75,
  shapevol: 1,
  distortvol: 1,
  distorttype: 0,
  delay: 0,
  busgain: 1,
  delayfeedback: 0.5,
  delaysync: 3 / 16,
  orbit: 0,
  i: 1,
  velocity: 1,
  fft: 8,
  tremolodepth: 1,
  tremolophase: 0,
  release: 0.01,
};

const getDefaultValue = name => defaults[name];

function getPhaser(begin, end, frequency = 1, depth = 0.5, centerFrequency = 1000, sweep = 2000) {
  const ac = getAudioContext();
  const lfo = getLfo(ac, { frequency, depth: sweep * 2, begin, end });

  //filters
  const numStages = 1; //num of filters in series
  let fOffset = 282; //for backward compat in #1800
  const filterChain = [];
  for (let i = 0; i < numStages; i++) {
    const filter = getNodeFromPool('filter', () => ac.createBiquadFilter());
    filter.type = 'notch';
    filter.gain.value = 1;
    filter.frequency.value = centerFrequency + fOffset;
    filter.Q.value = 2 - Math.min(Math.max(depth * 2, 0), 1.9);

    lfo.connect(filter.detune);
    fOffset += 282;
    filterChain.push(filter);
  }
  return { filterChain, lfo };
}

function getFilterType(ftype) {
  ftype = ftype ?? 0;
  const filterTypes = ['12db', 'ladder', '24db'];
  return typeof ftype === 'number' ? filterTypes[Math.floor(_mod(ftype, filterTypes.length))] : ftype;
}

//music programs/audio gear usually increments inputs/outputs from 1, we need to subtract 1 from the input because the webaudio API channels start at 0

function mapChannelNumbers(channels) {
  return (Array.isArray(channels) ? channels : [channels]).map((ch) => ch - 1);
}

class Chain {
  constructor() {
    this.audioNodes = [];
    this.tails = [];
  }
  connect(...nodes) {
    nodes.forEach((node) => {
      this.tails.forEach((tail) => {
        tail.connect(node);
      });
    });
    this.tails = nodes;
    this.audioNodes.push(...nodes);
    return this;
  }
  connectOne(idx, node) {
    this.tails[idx].connect(node);
    this.tails[idx] = node;
    this.audioNodes.push(node);
    return this;
  }
  releaseNodes() {
    this.audioNodes.forEach(releaseAudioNode);
    this.audioNodes = [];
    this.tails = [];
  }
}

export const superdough = (value, t, hapDuration, cps = 0.5, cycle = 0.5, preparedSource, effect, budget) => {
  // mapping from main FX and numbered FX chains to nodes
  const nodes = { main: {} };
  // new: t is always expected to be the absolute target onset time
  const ac = getAudioContext();
  const audioController = getSuperdoughAudioController();
  const { activeSoundSources, maxPolyphony, multiChannelOrbits } = audioController;

  let { stretch } = value;
  if (stretch != null) {
    //account for phase vocoder latency
    const latency = 0.04;
    t = t - latency;
  }
  if (typeof value !== 'object') {
    throw new Error(
      `expected hap.value to be an object, but got "${value}". Hint: append .note() or .s() to the end`,
      'error',
    );
  }

  // duration is passed as value too..
  value.duration = hapDuration;
  t = Math.max(t, ac.currentTime);
  // destructure
  let {
    s = getDefaultValue('s'),
    bank,
    postgain = getDefaultValue('postgain'),
    duckorbit,
    duckonset,
    duckattack,
    duckdepth,
    djf,
    release = getDefaultValue('release'),
    dry,
    delay = getDefaultValue('delay'),
    delayfeedback = getDefaultValue('delayfeedback'),
    delaysync = getDefaultValue('delaysync'),
    delaytime,
    orbit = getDefaultValue('orbit'),
    bus,
    busgain = getDefaultValue('busgain'),
    room,
    roomfade,
    roomlp,
    roomdim,
    roomsize,
    ir,
    irspeed,
    irbegin,
    i = getDefaultValue('i'),
    analyze, // analyser wet
    fft = getDefaultValue('fft'), // fftSize 0 - 10
    FX = [],
    FXrelease,
  } = value;

  delaytime = delaytime ?? cycleToSeconds(delaysync, cps);

  const orbitChannels = mapChannelNumbers(
    multiChannelOrbits ? [orbit * 2 + 1, orbit * 2 + 2] : getDefaultValue('channels'),
  );

  const channels = value.channels != null ? mapChannelNumbers(value.channels) : orbitChannels;
  const orbitBus = audioController.getOrbit(orbit, channels);
  if (duckorbit != null) {
    audioController.duck(duckorbit, t, duckonset, duckattack, duckdepth);
  }

  postgain = applyGainCurve(postgain);
  delay = applyGainCurve(delay);
  busgain = applyGainCurve(busgain);

  const end = t + hapDuration;
  const fullRelease = Math.max(release, FXrelease ?? 0);
  const endWithRelease = end + fullRelease;
  const chainID = ++audioController.nextId;
  // Offline playback schedules many non-overlapping notes before rendering.
  // Count voices sounding at this onset, not every note queued so far.
  for (const [id, voice] of activeSoundSources) {
    if (voice.end <= t) activeSoundSources.delete(id);
  }
  if (activeSoundSources.size >= maxPolyphony) {
    const [id, voice] = activeSoundSources.entries().next().value;
    voice.stop(t + 0.005);
    activeSoundSources.delete(id);
  }

  const chain = new Chain(); // connection manager which tracks audio nodes for releasing

  const onEnded = () => {
    activeSoundSources.delete(chainID);
    if (!ac.startRendering && ac.currentTime < endWithRelease && !audioController.stopped)
      webAudioTimeout(ac, () => chain.releaseNodes(), ac.currentTime, endWithRelease);
    else chain.releaseNodes();
  };
  const handle = preparedSource ? preparedSource(t, onEnded) : getSound(s).onTrigger(t, value, onEnded, cps);
  if (!handle) return false;
  const sourceNode = handle.node;
  nodes.main = { ...nodes.main, ...handle.nodes };
  const stop = budget ? (time) => {
    budget.end = Math.min(time, budget.end);
    handle.stop(time);
  } : handle.stop;
  activeSoundSources.set(chainID, { end: handle.end ?? endWithRelease + .01, stop });

  chain.connect(sourceNode);

  FX = [...FX, value]; // run through the FX chain and then run through all FX outside of it as well
  for (let [idx, fx] of Object.entries(FX)) {
    const key = idx == FX.length - 1 ? 'main' : idx;
    nodes[key] ??= {};
    const fxNodes = nodes[key];
    let {
      gain = getDefaultValue('gain'),
      velocity = getDefaultValue('velocity'),
      shapevol = getDefaultValue('shapevol'),
      distorttype = getDefaultValue('distorttype'),
      distortvol = getDefaultValue('distortvol'),
      tremolodepth = getDefaultValue('tremolodepth'),
      phaserdepth = getDefaultValue('phaserdepth'),
      delay = getDefaultValue('delay'),
      delayfeedback = getDefaultValue('delayfeedback'),
      delaysync = getDefaultValue('delaysync'),
      delaytime,
      i = getDefaultValue('i'),
    } = fx;
    gain = applyGainCurve(nanFallback(gain, 1));
    shapevol = applyGainCurve(shapevol);
    distortvol = applyGainCurve(distortvol);
    velocity = applyGainCurve(velocity);
    tremolodepth = applyGainCurve(tremolodepth);
    gain *= velocity; // velocity currently only multiplies with gain. it might do other things in the future
    delaytime = delaytime ?? cycleToSeconds(delaysync, cps);

    // Pinned custom effects precede stretch, filters and the stage gain.
    if (fx._phaseEffect) chain.connect(effect(fx._phaseEffect, t, end, endWithRelease));

    if (fx.stretch !== undefined) {
      const phaseVocoder = getWorklet(ac, 'phase-vocoder-processor', { pitchFactor: fx.stretch });
      chain.connect(phaseVocoder);
      fxNodes['stretch'] = [phaseVocoder];
    }

    if (fx.transient !== undefined) {
      const transProcessor = getWorklet(
        ac,
        'transient-processor',
        {},
        {
          processorOptions: {
            attack: fx.transient,
            sustain: fx.transsustain,
            begin: t,
            end: endWithRelease,
          },
        },
      );
      chain.connect(transProcessor);
      fxNodes['transient'] = transProcessor;
    }

    // gain stage
    const initialGain = gainNode(gain);
    fxNodes['gain'] = [initialGain];
    chain.connect(initialGain);

    // filter
    const ftype = getFilterType(fx.ftype ?? value.ftype);

    const filt = (params) => createFilter(ac, t, end, params, cps, cycle);
    if (fx.cutoff !== undefined) {
      const lpMap = {
        frequency: 'cutoff',
        q: 'resonance',
        attack: 'lpattack',
        decay: 'lpdecay',
        sustain: 'lpsustain',
        release: 'lprelease',
        env: 'lpenv',
        anchor: 'fanchor',
        model: 'ftype',
        drive: 'drive',
        rate: 'lprate',
        sync: 'lpsync',
        depth: 'lpdepth',
        depthfrequency: 'lpdepthfrequency',
        shape: 'lpshape',
        dcoffset: 'lpdc',
        skew: 'lpskew',
      };
      const lpParams = pickAndRename(fx, lpMap);
      lpParams.type = 'lowpass';
      lpParams.model = ftype;
      const { filter: lpf1, lfo: lfo1 } = filt(lpParams);
      fxNodes['lpf'] = [lpf1];
      fxNodes['lpf_lfo'] = [lfo1];
      chain.connect(lpf1);
      lfo1 && chain.audioNodes.push(lfo1);
      if (ftype === '24db') {
        const { filter: lpf2, lfo: lfo2 } = filt(lpParams);
        fxNodes['lpf'].push(lpf2);
        fxNodes['lpf_lfo'].push(lfo2);
        chain.connect(lpf2);
        lfo2 && chain.audioNodes.push(lfo2);
      }
    }

    if (fx.hcutoff !== undefined) {
      const hpMap = {
        frequency: 'hcutoff',
        q: 'hresonance',
        attack: 'hpattack',
        decay: 'hpdecay',
        sustain: 'hpsustain',
        release: 'hprelease',
        env: 'hpenv',
        anchor: 'fanchor',
        model: 'ftype',
        drive: 'drive',
        rate: 'hprate',
        sync: 'hpsync',
        depth: 'hpdepth',
        depthfrequency: 'hpdepthfrequency',
        shape: 'hpshape',
        dcoffset: 'hpdc',
        skew: 'hpskew',
      };
      const hpParams = pickAndRename(fx, hpMap);
      hpParams.type = 'highpass';
      const { filter: hpf1, lfo: lfo1 } = filt(hpParams);
      fxNodes['hpf'] = [hpf1];
      fxNodes['hpf_lfo'] = [lfo1];
      lfo1 && chain.audioNodes.push(lfo1);
      chain.connect(hpf1);
      if (ftype === '24db') {
        const { filter: hpf2, lfo: lfo2 } = filt(hpParams);
        fxNodes['hpf'].push(hpf2);
        fxNodes['hpf_lfo'].push(lfo2);
        chain.connect(hpf2);
        lfo2 && chain.audioNodes.push(lfo2);
      }
    }

    if (fx.bandf !== undefined) {
      const bpMap = {
        frequency: 'bandf',
        q: 'bandq',
        attack: 'bpattack',
        decay: 'bpdecay',
        sustain: 'bpsustain',
        release: 'bprelease',
        env: 'bpenv',
        anchor: 'fanchor',
        model: 'ftype',
        drive: 'drive',
        rate: 'bprate',
        sync: 'bpsync',
        depth: 'bpdepth',
        depthfrequency: 'bpdepthfrequency',
        shape: 'bpshape',
        dcoffset: 'bpdc',
        skew: 'bpskew',
      };
      const bpParams = pickAndRename(fx, bpMap);
      bpParams.type = 'bandpass';
      const { filter: bpf1, lfo: lfo1 } = filt(bpParams);
      fxNodes['bpf'] = [bpf1];
      fxNodes['bpf_lfo'] = [lfo1];
      chain.connect(bpf1);
      lfo1 && chain.audioNodes.push(lfo1);
      if (ftype === '24db') {
        const { filter: bpf2, lfo: lfo2 } = filt(bpParams);
        fxNodes['bpf'].push(bpf2);
        fxNodes['bpf_lfo'].push(lfo2);
        chain.connect(bpf2);
        lfo2 && chain.audioNodes.push(lfo2);
      }
    }

    if (fx.vowel !== undefined) {
      const vowelNode = new VowelNode(ac, fx.vowel);
      fxNodes['vowel'] = vowelNode.filters;
      chain.connect(vowelNode);
    }

    // effects
    if (fx.coarse !== undefined) {
      const coarseNode = getWorklet(ac, 'coarse-processor', { coarse: fx.coarse });
      fxNodes['coarse'] = [coarseNode];
      chain.connect(coarseNode);
    }
    if (fx.crush !== undefined) {
      const crushNode = getWorklet(ac, 'crush-processor', { crush: fx.crush });
      fxNodes['crush'] = [crushNode];
      chain.connect(crushNode);
    }
    if (fx.shape !== undefined) {
      const shapeNode = getWorklet(ac, 'shape-processor', { shape: fx.shape, postgain: shapevol });
      fxNodes['shape'] = [shapeNode];
      chain.connect(shapeNode);
    }
    if (fx.distort !== undefined) {
      const distortNode = getDistortion(fx.distort, distortvol, distorttype);
      fxNodes['distort'] = [distortNode];
      chain.connect(distortNode);
    }

    let tremolo = fx.tremolo;
    if (fx.tremolosync != null) {
      tremolo = cps * fx.tremolosync;
    }

    if (tremolo !== undefined) {
      // Allow clipping of modulator for more dynamic possiblities, and to prevent speaker overload
      // EX:  a triangle waveform will clip like this /-\ when the depth is above 1
      const gain = Math.max(1 - tremolodepth, 0);
      const amGain = new GainNode(ac, { gain });

      const time = cycle / cps;
      const lfo = getLfo(ac, {
        skew: fx.tremoloskew ?? (fx.tremoloshape != null ? 0.5 : 1),
        frequency: tremolo,
        depth: tremolodepth,
        time,
        dcoffset: 0,
        shape: fx.tremoloshape,
        phaseoffset: fx.tremolophase,
        min: 0,
        max: 1,
        curve: 1.5,
        begin: t,
        end: endWithRelease,
      });
      fxNodes['tremolo'] = [lfo];
      fxNodes['tremolo_gain'] = [amGain];
      lfo.connect(amGain.gain);
      chain.audioNodes.push(lfo);
      chain.connect(amGain);
    }

    if (fx.compressor !== undefined) {
      const compressorNode = getCompressor(
        ac,
        fx.compressor,
        fx.compressorRatio,
        fx.compressorKnee,
        fx.compressorAttack,
        fx.compressorRelease,
      );
      fxNodes['compressor'] = [compressorNode];
      chain.connect(compressorNode);
    }

    // panning
    if (fx.pan !== undefined) {
      const panner = ac.createStereoPanner();
      fxNodes['pan'] = [panner];
      panner.pan.value = 2 * fx.pan - 1;
      chain.connect(panner);
    }
    // phaser
    if (fx.phaserrate !== undefined && phaserdepth > 0) {
      const { filterChain, lfo } = getPhaser(
        t,
        endWithRelease,
        fx.phaserrate,
        phaserdepth,
        fx.phasercenter,
        fx.phasersweep,
      );
      fxNodes['phaser'] = [...filterChain];
      fxNodes['phaser_lfo'] = [lfo];
      filterChain.forEach((f) => chain.connect(f));
      chain.audioNodes.push(lfo);
    }
    // delay
    if (key !== 'main' && delay > 0 && delaytime > 0 && delayfeedback > 0) {
      const dry = gainNode(1);
      delayfeedback = clamp(delayfeedback, 0, 0.98);
      const delayNode = new FeedbackDelayNode(ac, 1, delaytime, delayfeedback);
      const wetDelay = gainNode(delay);
      const dryDelay = gainNode(fx.dry ?? 1);
      const sum = new GainNode(ac, { gain: 1, channelCount: 2, channelCountMode: 'explicit' });
      chain
        .connect(dry)
        .connect(dryDelay, delayNode)
        .connectOne(1, wetDelay) // connect delayNode -> wetDelay
        .connect(sum);
      chain.audioNodes.push(delayNode.feedbackGain, delayNode.delayGain);
      fxNodes['delay'] = [delayNode];
      fxNodes['delay_mix'] = [wetDelay];
    }
    // reverb
    if (key !== 'main' && fx.room > 0) {
      const roomIR = fx.ir;
      const dry = gainNode(1);
      const reverbNode = createReverb(ac,
        fx.roomsize,
        fx.roomfade,
        fx.roomlp,
        fx.roomdim,
        roomIR,
        fx.irspeed,
        fx.irbegin,
      );
      const wetReverb = gainNode(fx.room);
      const dryReverb = gainNode(fx.dry ?? 1);
      const sum = new GainNode(ac, { gain: 1, channelCount: 2, channelCountMode: 'explicit' });
      chain
        .connect(dry)
        .connect(dryReverb, reverbNode)
        .connectOne(1, wetReverb) // connect reverbNode -> wetReverb
        .connect(sum);
      fxNodes['room'] = [reverbNode];
      fxNodes['room_mix'] = [wetReverb];
    }
  }

  if (FXrelease !== undefined && FXrelease > release) {
    const releaseNode = gainNode(1);
    releaseNode.gain.setValueAtTime(1, end + release);
    releaseNode.gain.linearRampToValueAtTime(0, endWithRelease);
    chain.connect(releaseNode);
  }

  // last gain
  const post = new GainNode(ac, { gain: postgain });
  nodes.main['post'] = [post];
  chain.connect(post);

  // delay
  if (delay > 0 && delaytime > 0 && delayfeedback > 0) {
    const delayNode = orbitBus.getDelay(delaytime, delayfeedback, t);
    nodes.main['delay'] = [delayNode];
    const delaySend = orbitBus.sendDelay(post, delay);
    nodes.main['delay_mix'] = [delaySend];
    chain.audioNodes.push(delaySend);
  }
  // reverb
  if (room > 0) {
    const roomIR = ir;
    const roomNode = orbitBus.getReverb(roomsize, roomfade, roomlp, roomdim, roomIR, irspeed, irbegin);
    nodes.main['room'] = [roomNode];
    const reverbSend = orbitBus.sendReverb(post, room, roomNode);
    nodes.main['room_mix'] = [reverbSend];
    chain.audioNodes.push(reverbSend);
  }
  if (bus != null) {
    const busNode = audioController.getBus(bus);
    const busSend = effectSend(post, busNode, busgain);
    chain.audioNodes.push(busSend);
  }

  if (djf != null) {
    const djfNode = orbitBus.getDjf(djf, t);
    nodes.main['djf'] = [djfNode];
  }

  // analyser
  if (analyze != null && !(ac instanceof OfflineAudioContext)) {
    for (const id of Array.isArray(analyze) ? analyze : [analyze]) {
      const analyserNode = audioController.output.analyser(id, 2 ** (fft + 5));
      const analyserSend = effectSend(post, analyserNode, 1);
      chain.audioNodes.push(analyserSend);
    }
  }
  if (dry != null) {
    dry = applyGainCurve(dry);
    const dryGain = new GainNode(ac, { gain: dry });
    chain.connect(dryGain);
    orbitBus.connectToOutput(dryGain);
  } else {
    orbitBus.connectToOutput(post);
  }

  // finally, now that `nodes` is populated, set up modulators
  FX.forEach((fx, idx) => {
    const key = idx === FX.length - 1 ? 'main' : idx;
    if (fx.lfo) {
      for (const id of fx.lfo.__ids) {
        const params = fx.lfo[id];
        params.fxi ??= key;
        const lfo = connectLFO(
          id,
          {
            ...params,
            cps,
            cycle,
            begin: t,
            end: endWithRelease,
          },
          nodes,
        );
        lfo && chain.audioNodes.push(lfo);
      }
    }
    if (fx.env) {
      for (const id of fx.env.__ids) {
        const params = fx.env[id];
        params.fxi ??= key;
        const env = connectEnvelope(
          id,
          {
            ...params,
            begin: t,
            end: endWithRelease,
          },
          nodes,
        );
        env && chain.audioNodes.push(env);
      }
    }
    if (fx.bmod) {
      for (const id of fx.bmod.__ids) {
        const params = fx.bmod[id];
        params.fxi ??= key;
        const { toCleanup } = connectBusModulator({ ...params, begin: t, end: endWithRelease }, nodes, audioController);
        chain.audioNodes.push(...toCleanup);
      }
    }
  });
  return true;
};
