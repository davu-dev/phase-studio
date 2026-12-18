import reverbGen from './reverbGen.mjs';


export function createReverb(ac, duration, fade, lp, dim, ir, irspeed, irbegin) {
  const convolver = ac.createConvolver();
  convolver.generate = (d = 2, fade = 0.1, lp = 15000, dim = 1000, ir, irspeed, irbegin) => {
    convolver.duration = d;
    convolver.fade = fade;
    convolver.lp = lp;
    convolver.dim = dim;
    convolver.ir = ir;
    convolver.irspeed = irspeed;
    convolver.irbegin = irbegin;
    if (ir) {
      convolver.buffer = ir;
    } else {
      reverbGen.generateReverb(
        {
          audioContext: ac,
          numChannels: 2,
          decayTime: d,
          fadeInTime: fade,
          lpFreqStart: lp,
          lpFreqEnd: dim,
        },
        (buffer) => {
          convolver.buffer = buffer;
        },
      );
    }
  };
  convolver.generate(duration, fade, lp, dim, ir, irspeed, irbegin);
  return convolver;
};
