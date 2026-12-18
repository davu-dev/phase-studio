/*
superdoughoutput.mjs - Output controller for superdough

Handles setting up and mixing to the outputs as well as all global (orbit) effects

Copyright (C) 2025 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/superdough/superdoughoutput.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { FeedbackDelayNode } from './feedbackdelay.mjs';
import { createReverb } from './reverb.mjs';
import { effectSend, getWorklet } from './helpers.mjs';
import { errorLogger } from './logger.mjs';
import { clamp } from './util.mjs';

const hasChanged = (now, before) => now !== undefined && now !== before;
// Node with fixed stereo channel count to prevent clicking when the input signal
// switches from mono to stereo
const getStereoNode = (ac) => new GainNode(ac, { gain: 1, channelCount: 2, channelCountMode: 'explicit' });

export class Orbit {
  reverbNode;
  impulses = new Map();
  delayNode;
  output;
  summingNode;
  djfNode;
  audioContext;

  constructor(audioContext) {
    this.audioContext = audioContext;
    this.output = getStereoNode(audioContext);
    this.summingNode = getStereoNode(audioContext);
    this.summingNode.connect(this.output);
  }

  disconnect() {
    this.output.disconnect();
    this.summingNode.disconnect();
    this.delayNode?.disconnect();
    this.reverbNode?.disconnect();
    for (const node of this.impulses.values()) node.disconnect();
    this.impulses.clear();
    this.djfNode?.port.postMessage('dispose');
    this.djfNode?.disconnect();
  }

  getDjf(value, t = 0) {
    if (this.djfNode == null) {
      this.djfNode = getWorklet(this.audioContext, 'djf-processor', { value });
      this.summingNode.disconnect();
      this.summingNode.connect(this.djfNode);
      this.djfNode.connect(this.output);
    }
    const val = this.djfNode.parameters.get('value');
    val.setValueAtTime(value, t);
    return this.djfNode;
  }

  getDelay(delaytime = 0, feedback = 0.5, t) {
    feedback = clamp(feedback, 0, 0.98);
    if (this.delayNode == null) {
      this.delayNode = new FeedbackDelayNode(this.audioContext, 1, delaytime, feedback);
      this.delayNode.connect(this.summingNode);
      this.delayNode.start?.(t); // for some reason, this throws when audion extension is installed..
    }
    this.delayNode.delayTime.value !== delaytime && this.delayNode.delayTime.setValueAtTime(delaytime, t);
    this.delayNode.feedback.value !== feedback && this.delayNode.feedback.setValueAtTime(feedback, t);
    return this.delayNode;
  }

  getReverb(duration, fade, lp, dim, ir, irspeed, irbegin) {
    // Convolver.buffer is immediate. Keep each scheduled impulse intact
    // when the next event in a lookahead window selects a different one.
    if (ir) {
      if (!this.impulses.has(ir)) {
        if (this.impulses.size >= 16) throw Error('Use up to 16 impulse responses per orbit.');
        const node = createReverb(this.audioContext, duration, fade, lp, dim, ir, irspeed, irbegin);
        node.connect(this.summingNode);
        this.impulses.set(ir, node);
      }
      return this.impulses.get(ir);
    }
    // If no reverb has been created for a given orbit, create one
    if (this.reverbNode == null) {
      this.reverbNode = createReverb(this.audioContext, duration, fade, lp, dim, ir, irspeed, irbegin);
      this.reverbNode.connect(this.summingNode);
    }

    if (
      hasChanged(duration, this.reverbNode.duration) ||
      hasChanged(fade, this.reverbNode.fade) ||
      hasChanged(lp, this.reverbNode.lp) ||
      hasChanged(dim, this.reverbNode.dim) ||
      hasChanged(irspeed, this.reverbNode.irspeed) ||
      hasChanged(irbegin, this.reverbNode.irbegin) ||
      this.reverbNode.ir !== ir
    ) {
      // only regenerate when something has changed
      // avoids endless regeneration on things like
      // stack(s("a"), s("b").rsize(8)).room(.5)
      // this only works when args may stay undefined until here
      // setting default values breaks this
      this.reverbNode.generate(duration, fade, lp, dim, ir, irspeed, irbegin);
    }
    return this.reverbNode;
  }
  sendReverb(node, amount, room) {
    return effectSend(node, room, amount);
  }

  sendDelay(node, amount) {
    return effectSend(node, this.delayNode, amount);
  }

  duck(t, onsettime = 0, attacktime = 0.1, depth = 1) {
    const onset = onsettime;
    const attack = Math.max(attacktime, 0.002);
    const gainParam = this.output.gain;
    // Schedule directly in audio time; an ended callback might run after
    // an offline render has already passed the duck.
    const start = Math.max(t, this.audioContext.currentTime);
    const duckedVal = clamp(1 - Math.sqrt(depth), 0.01, 1);
    gainParam.cancelScheduledValues(start);
    gainParam.setValueAtTime(1, start);
    gainParam.exponentialRampToValueAtTime(duckedVal, start + onset);
    gainParam.exponentialRampToValueAtTime(1, start + onset + attack);
  }

  connectToOutput(node) {
    node.connect(this.summingNode);
  }
}

export class SuperdoughAudioController {
  audioContext;
  output;
  nodes = Object.create(null);
  buses = Object.create(null);
  noiseCache = Object.create(null);
  activeSoundSources = new Map();
  nextId = 0;

  constructor(audioContext, output, { polyphony = 128, orbitChannels = false }) {
    this.audioContext = audioContext;
    this.output = output;
    this.maxPolyphony = polyphony;
    this.multiChannelOrbits = orbitChannels;
  }

  disconnect() {
    Object.values(this.nodes).forEach(node => node.disconnect());
    Object.values(this.buses).forEach(bus => bus.disconnect());
    this.output.disconnect();
    this.nodes = Object.create(null);
    this.buses = Object.create(null);
    this.noiseCache = Object.create(null);
  }

  duck(targetOrbits, t, onsettime = 0, attacktime = 0.1, depth = 1) {
    const targetArr = [targetOrbits].flat();
    const onsetArr = [onsettime].flat();
    const attackArr = [attacktime].flat();
    const depthArr = [depth].flat();

    targetArr.forEach((target, idx) => {
      const orbit = this.nodes[target];

      if (orbit == null) {
        errorLogger(new Error(`duck target orbit ${target} does not exist`), 'superdough');
        return;
      }
      const onset = onsetArr[idx] ?? onsetArr[0];
      const attack = Math.max(attackArr[idx] ?? attackArr[0], 0.002);
      const depth = depthArr[idx] ?? depthArr[0];

      orbit.duck(t, onset, attack, depth);
    });
  }

  getOrbit(orbitNum, channels) {
    if (this.nodes[orbitNum] == null) {
      if (Object.keys(this.nodes).length >= 32) throw Error('Use at most 32 Strudel orbits per track.');
      this.nodes[orbitNum] = new Orbit(this.audioContext);
      this.output.connectToDestination(this.nodes[orbitNum].output, channels);
    }
    return this.nodes[orbitNum];
  }

  getBus(busNum) {
    if (this.buses[busNum] == null) {
      if (Object.keys(this.buses).length >= 32) throw Error('Use at most 32 Strudel buses per track.');
      this.buses[busNum] = getStereoNode(this.audioContext);
    }
    return this.buses[busNum];
  }
}
