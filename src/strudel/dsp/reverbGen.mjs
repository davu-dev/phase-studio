// Copyright 2014 Alan deLespinasse
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.



var reverbGen = {};

/** Generates a reverb impulse response.

 @tags internals
 @param {!Object} params TODO: Document the properties.
 @param {!function(!AudioBuffer)} callback Function to call when
  the impulse response has been generated. The impulse response
  is passed to this function as its parameter. May be called
  immediately within the current execution context, or later. */
reverbGen.generateReverb = function (params, callback) {
  var audioContext = params.audioContext;
  var sampleRate = audioContext.sampleRate;
  var numChannels = params.numChannels || 2;
  // params.decayTime is the -60dB fade time. We let it go 50% longer to get to -90dB.
  var totalTime = params.decayTime * 1.5;
  var decaySampleFrames = Math.round(params.decayTime * sampleRate);
  var numSampleFrames = Math.round(totalTime * sampleRate);
  var fadeInSampleFrames = Math.round((params.fadeInTime || 0) * sampleRate);
  // 60dB is a factor of 1 million in power, or 1000 in amplitude.
  var decayBase = Math.pow(1 / 1000, 1 / decaySampleFrames);
  var reverbIR = audioContext.createBuffer(numChannels, numSampleFrames, sampleRate);
  for (var i = 0; i < numChannels; i++) {
    var chan = reverbIR.getChannelData(i);
    for (var j = 0; j < numSampleFrames; j++) {
      chan[j] = randomSample() * Math.pow(decayBase, j);
    }
    for (var j = 0; j < fadeInSampleFrames; j++) {
      chan[j] *= j / fadeInSampleFrames;
    }
  }

  applyGradualLowpass(reverbIR, params.lpFreqStart || 0, params.lpFreqEnd || 0, params.decayTime, callback);
};


// Precompute the roll-off in this context. A second asynchronous offline
// render races the first notes of a bounce and may finish after teardown.
function applyGradualLowpass(input, from, to, seconds, callback) {
  if (from) {
    for (let i = 0; i < input.numberOfChannels; i++) {
      const data = input.getChannelData(i);
      let out = 0;
      for (let j = 0; j < data.length; j++) {
        const cutoff = from + (to - from) * Math.min(1, j / (seconds * input.sampleRate));
        const amount = 1 - Math.exp(-2 * Math.PI * Math.max(0, cutoff) / input.sampleRate);
        out += amount * (data[j] - out);
        data[j] = out;
      }
    }
  }
  callback(input);
}

var randomSample = function () {
  return Math.random() * 2 - 1;
};

export default reverbGen;
