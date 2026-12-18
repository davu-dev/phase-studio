import{l as y,b as w,_ as g}from"./index-CyvvZRh5.js";const S=`; returns value of given key in given "string map"
; keymap("freq", "note/c3/freq/220/gain/0.5")
; yields "220"
opcode keymap, S, SS
  Skey, Smap xin
  idelimiter = strindex(Smap, strcat(Skey, "/"))
  ifrom = idelimiter + strlen(Skey) + 1
  Svalue = strsub(Smap, ifrom, strlen(Smap))
  Svalue = strsub(Svalue, 0, strindex(Svalue, "/"))
  xout Svalue
endop

; TODO add incredibly dope synths
instr organ
    iduration = p3
    ifreq = p4
    igain = p5
    ioct = octcps(ifreq)

    asig = vco2(igain, ifreq, 12, .5) ; my edit
    kpwm = oscili(.1, 5)
    asig = vco2(igain, ifreq, 4, .5 + kpwm)
    asig += vco2(igain/4, ifreq * 2)

    ; filter
    ; idepth = 2
    ; acut = transegr:a(0, .005, 0, idepth, .06, -4.2, 0.001, .01, -4.2, 0) ; filter envelope
    ; asig = zdf_2pole(asig, cpsoct(ioct + acut), 0.5)

    ; amp envelope
    iattack = .001
    irelease = .05
    asig *= linsegr:a(0, iattack, 1, iduration, 1, irelease, 0)

    out(asig, asig)

endin

instr triangle
  iduration = p3
  ifreq = p4
  igain = p5
  ioct = octcps(ifreq)

  asig = vco2(igain, ifreq, 12, .5)

  ; amp envelope
  iattack = .001
  irelease = .05
  asig *= linsegr:a(0, iattack, 1, iduration, 1, irelease, 0)

  out(asig, asig)
endin

instr pad
    iduration = p3
    ifreq = p4
    igain = p5
    ioct = octcps(ifreq)

    asig = vco2(igain, ifreq, 0)

    ; amp envelope
    iattack = .5
    irelease = .1
    asig *= linsegr:a(0, iattack, 1, iduration, 1, irelease, 0)

    idepth = 2
    acut = transegr:a(0, .005, 0, idepth, .06, -4.2, 0.001, .01, -4.2, 0)
    asig = zdf_2pole(asig, 1000, 2)

    out(asig, asig)
endin


gisine	ftgen	0, 0, 4096, 10, 1

instr bow
    kpres = 2
    krat = 0.16
    kvibf = 6.12723

    kvib  linseg 0, 0.5, 0, 1, 1, p3-0.5, 1
    kvamp = kvib * 0.01
    asig  wgbow .7, p4, kpres, krat, kvibf, kvamp, gisine
    asig = asig*p5
    outs asig, asig
endin


instr Meta
    Smap = strget(p6)
    Sinstrument = keymap("s", Smap)
    schedule(Sinstrument, 0, p3, p4, p5)
    ; TODO find a way to pipe Sinstrument through effects
endin`;function k(r){return"sr="+r+`
ksmps=64
nchnls=2
0dbfs=1
`+S+`
`}async function I(r,d,u,p){const i=new Set(d.fileIds),t=new Set(u.mode==="live"?u.patterns.filter(e=>i.has(e.id)).map(e=>e.homeTrackId):u.clips.filter(e=>!e.muted&&!e.performance&&i.has(e.patternId)).map(e=>e.trackId));if(t.size>8)throw Error("Use up to eight simultaneous Csound track returns.");const s=new Map;return await Promise.all([...t].map(async e=>s.set(e,await C(r,d,p)))),{connect(e){for(const[n,c]of s)c.connect(e.track(n))},schedule(e,n,c){const f=r.currentTime;for(const o of e){if(!o.csound||o.carried||o.start+n<f-.06||o.seconds<(c.checkpoint?.committed??0)-1e-9)continue;const a=s.get(o.trackId);if(!a)throw Error("No Csound return for this track. Apply .csound() in the playing file.");a.send(o,y(o.start+n-f,d),c.onWarning)}}}}async function C(r,d,u){const{Csound:p}=await g(async()=>{const{Csound:a}=await import("./csound-x_yNPkA3.js");return{Csound:a}},[],import.meta.url);u.throwIfAborted();const i=new AudioContext({sampleRate:r.sampleRate}),t=i.createMediaStreamDestination(),s=r.createMediaStreamSource(t.stream);let e,n=!1,c;function f(){n||(n=!0,s.disconnect(),t.stream.getTracks().forEach(a=>a.stop()),e?.terminateInstance().catch(()=>{}),i.state!=="closed"&&i.close().catch(()=>{}))}u.addEventListener("abort",f,{once:!0});async function o(){if(await i.resume(),e=await p({audioContext:i,autoConnect:!1}),n)return e.terminateInstance();if(await e.setOption("-m0d"),await e.setOption("--sample-accurate"),await e.setOption("-odac"),await e.compileOrc(k(i.sampleRate)))throw Error("Could not load Csound instruments.");if(await e.start())throw Error("Could not start Csound.");if(d.orchestra.trim()&&await e.compileOrc(d.orchestra))throw Error("Csound rejected this orchestra. Check the instrument code.");(await e.getNode()).connect(t)}try{await Promise.race([o(),new Promise((a,l)=>{c=setTimeout(()=>l(Error("Csound startup timed out. Check AudioWorklet support.")),8e3)})]),u.throwIfAborted()}catch(a){throw f(),a}finally{clearTimeout(c)}return{connect(a){s.connect(a)},send(a,l,h){if(!n)try{const m=w(a,l);m&&e.inputMessage(m).catch(v=>{n||h?.(v)})}catch(m){h?.(m)}}}}async function b(r,d,u,p){const{Csound:i}=await g(async()=>{const{Csound:f}=await import("./csound-x_yNPkA3.js");return{Csound:f}},[],import.meta.url);p.throwIfAborted();let t,s,e,n=!1;async function c(){if(t=await i({useWorker:!0,useSAB:!1,autoConnect:!1}),n)return t.terminateInstance();if(await t.setOption("-m0d"),await t.setOption("--sample-accurate"),await t.setOption("-Wf"),await t.setOption("-ophase.wav"),await t.compileOrc(k(r.sampleRate)+d.orchestra))throw Error("Csound rejected this orchestra. Check the instrument code.");if(await t.readScore(u))throw Error("Csound rejected the score.");const f=new Promise(a=>t.once("renderEnded",a));if(await t.start())throw Error("Could not start the Csound render.");await f,await t.cleanup();const o=await t.fs.readFile("phase.wav");return r.decodeAudioData(o.buffer)}try{return await Promise.race([c(),new Promise((f,o)=>{e=()=>o(p.reason),p.addEventListener("abort",e,{once:!0}),s=setTimeout(()=>o(Error("Csound rendering timed out. Try a shorter range.")),3e4)})])}finally{n=!0,clearTimeout(s),p.removeEventListener("abort",e),await t?.terminateInstance()}}async function O(r,d,u,p,i){const t=new Map;for(const s of p)for(const e of s){if(!e.csound)continue;const n=w(e,e.start);n&&(t.has(e.trackId)||t.set(e.trackId,[]),t.get(e.trackId).push(n))}if(r.length*t.size*8>256*1024**2)throw Error("Shorten the range or use fewer Csound tracks to keep stereo returns under 256 MiB.");for(const[s,e]of t){i.throwIfAborted(),e.push("e "+r.length/r.sampleRate,"");const n=await b(r,u,e.join(`
`),i);i.throwIfAborted();const c=r.createBufferSource();c.buffer=n,c.connect(d.track(s)),c.start(0)}}export{I as openCsound,O as renderCsound};
