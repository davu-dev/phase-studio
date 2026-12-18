import{t as w,m as v,r as W,b as Z,_ as B,l as k}from"./index-uhHkMQxH.js";const H=`; returns value of given key in given "string map"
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
endin`,A=new WeakMap;async function f(t){A.has(t)||A.set(t,t.audioWorklet.addModule(new URL("data:text/javascript;base64,Ly8gUnVucyBvbiB0aGUgcmVjZWl2aW5nIGF1ZGlvIGNsb2NrLiBOZXZlciBjb3B5IGNhbGlicmF0aW9uIGF1ZGlvIHRvIG91dHB1dC4KY2xhc3MgQ3NvdW5kUHJvYmUgZXh0ZW5kcyBBdWRpb1dvcmtsZXRQcm9jZXNzb3IgewogIGNvbnN0cnVjdG9yKCkgewogICAgc3VwZXIoKQogICAgdGhpcy5wb3J0Lm9ubWVzc2FnZSA9ICgpID0+IHsgdGhpcy5kb25lID0gdHJ1ZSB9CiAgfQogIHByb2Nlc3MoaW5wdXRzKSB7CiAgICBpZiAodGhpcy5kb25lKSByZXR1cm4gZmFsc2UKICAgIGNvbnN0IHNhbXBsZXMgPSBpbnB1dHNbMF0/LlswXQogICAgZm9yIChsZXQgaSA9IDA7IGkgPCAoc2FtcGxlcz8ubGVuZ3RoID8/IDApOyBpKyspIHsKICAgICAgaWYgKE1hdGguYWJzKHNhbXBsZXNbaV0pIDwgLjAyIHx8IGN1cnJlbnRGcmFtZSArIGkgPCB0aGlzLm5leHQpIGNvbnRpbnVlCiAgICAgIHRoaXMucG9ydC5wb3N0TWVzc2FnZShjdXJyZW50RnJhbWUgKyBpKQogICAgICB0aGlzLm5leHQgPSBjdXJyZW50RnJhbWUgKyBpICsgc2FtcGxlUmF0ZSAqIC4wMwogICAgfQogICAgcmV0dXJuIHRydWUKICB9Cn0KcmVnaXN0ZXJQcm9jZXNzb3IoJ3BoYXNlLWNzb3VuZC1wcm9iZScsIENzb3VuZFByb2JlKQoKLy8gQ3NvdW5kIG93bnMgYSBzZXBhcmF0ZSBjb250ZXh0LiBQcmVzZXJ2ZSBpdHMgZnJhbWUgbnVtYmVycyBhY3Jvc3MgdGhhdAovLyBib3VuZGFyeS4gQSBNZWRpYVN0cmVhbSB3b3VsZCByZXNhbXBsZSBhbmQgYWRhcHQgaXRzIGJ1ZmZlciBtaWQtbm90ZS4KY2xhc3MgQ3NvdW5kU2VuZGVyIGV4dGVuZHMgQXVkaW9Xb3JrbGV0UHJvY2Vzc29yIHsKICBjb25zdHJ1Y3RvcigpIHsKICAgIHN1cGVyKCkKICAgIHRoaXMucG9ydC5vbm1lc3NhZ2UgPSAoeyBkYXRhIH0pID0+IHsKICAgICAgaWYgKGRhdGEgPT09ICdzdG9wJykgewogICAgICAgIHRoaXMuZG9uZSA9IHRydWUKICAgICAgICB0aGlzLmxpbms/LmNsb3NlKCkKICAgICAgfSBlbHNlIHRoaXMubGluayA9IGRhdGEKICAgIH0KICB9CiAgcHJvY2VzcyhpbnB1dHMpIHsKICAgIGlmICh0aGlzLmRvbmUpIHJldHVybiBmYWxzZQogICAgaWYgKHRoaXMubGluayAmJiBpbnB1dHNbMF0/Lmxlbmd0aCkKICAgICAgdGhpcy5saW5rLnBvc3RNZXNzYWdlKHsgZnJhbWU6IGN1cnJlbnRGcmFtZSwgY2hhbm5lbHM6IGlucHV0c1swXSB9KQogICAgcmV0dXJuIHRydWUKICB9Cn0KCmNsYXNzIENzb3VuZFJlY2VpdmVyIGV4dGVuZHMgQXVkaW9Xb3JrbGV0UHJvY2Vzc29yIHsKICBjb25zdHJ1Y3RvcigpIHsKICAgIHN1cGVyKCkKICAgIHRoaXMuYmxvY2tzID0gbmV3IE1hcCgpCiAgICB0aGlzLnBvcnQub25tZXNzYWdlID0gKHsgZGF0YSB9KSA9PiB7CiAgICAgIGlmIChkYXRhID09PSAnc3RvcCcpIHsKICAgICAgICB0aGlzLmRvbmUgPSB0cnVlCiAgICAgICAgdGhpcy5saW5rPy5jbG9zZSgpCiAgICAgICAgdGhpcy5ibG9ja3MuY2xlYXIoKQogICAgICAgIHJldHVybgogICAgICB9CiAgICAgIHRoaXMubGluayA9IGRhdGEKICAgICAgZGF0YS5vbm1lc3NhZ2UgPSAoeyBkYXRhOiB7IGZyYW1lLCBjaGFubmVscyB9IH0pID0+IHsKICAgICAgICBjb25zdCBzaXplID0gY2hhbm5lbHNbMF0ubGVuZ3RoCiAgICAgICAgLy8gQSBmaXhlZCA0MCBtcyBvZiBoZWFkcm9vbSBsZXRzIHRoZSB0d28gYXVkaW8gdGhyZWFkcyB3YWtlIHVwCiAgICAgICAgLy8gc2VwYXJhdGVseSB3aXRob3V0IHNoaWZ0aW5nIGEgbm90ZSBpbiB0aGUgcmVjZWl2aW5nIHRpbWVsaW5lLgogICAgICAgIHRoaXMuZXBvY2ggPz89IGN1cnJlbnRGcmFtZSAtIGZyYW1lICsgTWF0aC5jZWlsKHNhbXBsZVJhdGUgKiAuMDQgLyBzaXplKSAqIHNpemUKICAgICAgICBjb25zdCBhdCA9IGZyYW1lICsgdGhpcy5lcG9jaAogICAgICAgIGlmIChhdCA8IGN1cnJlbnRGcmFtZSB8fCB0aGlzLmJsb2Nrcy5zaXplID49IDEyOCkgewogICAgICAgICAgaWYgKCF0aGlzLndhcm5lZCkgdGhpcy5wb3J0LnBvc3RNZXNzYWdlKCdsYXRlJykKICAgICAgICAgIHRoaXMud2FybmVkID0gdHJ1ZQogICAgICAgIH0gZWxzZSB0aGlzLmJsb2Nrcy5zZXQoYXQsIGNoYW5uZWxzKQogICAgICB9CiAgICB9CiAgfQogIHByb2Nlc3MoXywgb3V0cHV0cykgewogICAgaWYgKHRoaXMuZG9uZSkgcmV0dXJuIGZhbHNlCiAgICBjb25zdCBjaGFubmVscyA9IHRoaXMuYmxvY2tzLmdldChjdXJyZW50RnJhbWUpCiAgICBpZiAoY2hhbm5lbHMpIHsKICAgICAgY29uc3Qgb3V0cHV0ID0gb3V0cHV0c1swXQogICAgICBvdXRwdXRbMF0uc2V0KGNoYW5uZWxzWzBdKQogICAgICBvdXRwdXRbMV0uc2V0KGNoYW5uZWxzWzFdID8/IGNoYW5uZWxzWzBdKQogICAgICB0aGlzLmJsb2Nrcy5kZWxldGUoY3VycmVudEZyYW1lKQogICAgfQogICAgcmV0dXJuIHRydWUKICB9Cn0KcmVnaXN0ZXJQcm9jZXNzb3IoJ3BoYXNlLWNzb3VuZC1zZW5kJywgQ3NvdW5kU2VuZGVyKQpyZWdpc3RlclByb2Nlc3NvcigncGhhc2UtY3NvdW5kLXJlY2VpdmUnLCBDc291bmRSZWNlaXZlcikK",import.meta.url)));try{await A.get(t)}catch(c){throw A.delete(t),c}}function y(t){t.port.postMessage("stop"),t.port.close(),t.disconnect()}async function X(t,c,g){await Promise.all([f(t),f(c)]),g.throwIfAborted();const I=new AudioWorkletNode(c,"phase-csound-send"),i=new AudioWorkletNode(t,"phase-csound-receive",{numberOfInputs:0,outputChannelCount:[2]});g.addEventListener("abort",()=>{y(I),y(i)},{once:!0});const{port1:a,port2:l}=new MessageChannel;return I.port.postMessage(a,[a]),i.port.postMessage(l,[l]),I.connect(c.destination),{sender:I,input:i}}async function S(t,c,g,I){const i=new AudioWorkletNode(t,"phase-csound-probe");g.connect(i),i.connect(t.destination);let a,l;try{const s=t.sampleRate,o=[],r=Number(await c.getCurrentTimeSamples());I.throwIfAborted();const d=Math.round(t.currentTime*s),e=[.04,.1,.16].map(u=>r+Math.round(u*s)),p=new Promise((u,C)=>{a=()=>C(I.reason),I.addEventListener("abort",a,{once:!0}),l=setTimeout(u,750),i.port.onmessage=({data:b})=>{o.push(b),o.length===e.length&&u()}}),h={csound:{instrument:"PhaseLatencyProbe",frequency:440},gate:.004,cps:1,value:{}};if(await Promise.all([p,...e.map(u=>c.inputMessage(w(h,u,s)))]),o.length!==e.length)return;const m=o.map((u,C)=>u-e[C]),n=v(s,m.map(u=>u+r-d));if(n)return{...n,epoch:n.latencyFrames+d-r}}finally{clearTimeout(l),I.removeEventListener("abort",a),g.disconnect(i),y(i)}}function G(t){return"sr="+t+`
ksmps=64
nchnls=2
0dbfs=1
`+H+`
`}async function z(t,c,g,I,i){const a=new Set(c.fileIds),l=new Set(g.mode==="live"?g.patterns.filter(e=>a.has(e.id)).map(e=>e.homeTrackId):g.clips.filter(e=>!e.muted&&!e.performance&&a.has(e.patternId)&&(!i||e.start<i.end&&e.start+e.length>i.start)).map(e=>e.trackId)),s=new Map([...l].map(e=>[e,{trackId:e,...c}])),o=W(c.captures),r=new Map;for(const[e,p]of o)e===p&&s.set(e,c.captures.get(e));if(s.size>8)throw Error("Use up to eight simultaneous Csound track returns.");const d=new Map;return await Promise.all([...s].map(async([e,p])=>d.set(e,await N(t,p,I)))),{orchestra:c.orchestra,latencies:[...d].map(([e,p])=>({id:e,...p.latency})),connect(e){for(const[p,h]of d){const m=s.get(p),n=e.track(m.trackId);if(o.has(p)){const u=t.createGain();u.connect(n),r.set(p,u.gain),h.connect(u)}else h.connect(n)}},schedule(e,p,h){const m=t.currentTime;for(const n of e){const u=n.captured?o.get(n.clipId):n.trackId;if(n.captured&&n.volume!=null&&r.has(u)){const b=r.get(u);n.initial?b.setValueAtTime(n.volume,n.start+p):b.setTargetAtTime(n.volume,n.start+p,.008)}if(!n.csound||n.carried||n.start+p<m-.06)continue;const C=d.get(u);if(!C)throw Error("No Csound return for this track. Apply .csound() in the playing file.");C.send(n,n.start+p,h.onWarning)&&(n.played=!0,n.duration=Math.min(n.gate*n.cps-(n.elapsed??0),n.gateLimit??1/0))}}}}const V=`
instr PhaseLatencyProbe
aHit mpulse 0.5, 0
outs aHit, aHit
endin
instr PhaseNamedEvent
Sname strget p4
Sdata strget p9
inow times
schedule Sname, max(0, p5 - inow), p6, p7, p8, Sdata
endin
instr PhaseNumberedEvent
Sdata strget p9
inow times
schedule p4, max(0, p5 - inow), p6, p7, p8, Sdata
endin
`;async function N(t,c,g){const{Csound:I}=await B(async()=>{const{Csound:m}=await import("./csound-x_yNPkA3.js");return{Csound:m}},[],import.meta.url);g.throwIfAborted();const i=new AudioContext({sampleRate:t.sampleRate}),a=new AbortController;let l,s=!1,o=c.latencyMs==null?{latencyMs:45,estimated:!0}:{latencyMs:c.latencyMs},r,d=!1,e;function p(){d||(d=!0,a.abort(),r?.terminateInstance().catch(()=>{}),i.state!=="closed"&&i.close().catch(()=>{}))}g.addEventListener("abort",p,{once:!0});async function h(){if(await i.resume(),r=await I({audioContext:i,autoConnect:!1}),d)return r.terminateInstance();await r.setOption("-m0d"),await r.setOption("--sample-accurate"),await r.setOption("-odac");const m=await X(t,i,a.signal);if(l=m.input,l.port.onmessage=()=>{s=!0},await r.compileOrc(G(i.sampleRate)+V))throw Error("Could not load Csound instruments.");if((await r.getNode()).connect(m.sender),await r.start())throw Error("Could not start Csound.");if(c.latencyMs==null)try{o=await S(t,r,l,g)??o}catch{g.throwIfAborted()}if(g.throwIfAborted(),c.orchestra.trim()&&await r.compileOrc(c.orchestra))throw Error("Csound rejected this orchestra. Check the instrument code.")}try{await Promise.race([h(),new Promise((m,n)=>{e=setTimeout(()=>n(Error("Csound startup timed out. Check AudioWorklet support.")),8e3)})]),g.throwIfAborted()}catch(m){throw p(),m}finally{clearTimeout(e)}return{latency:o,connect(m){l.connect(m)},send(m,n,u){if(!d)try{s&&(u?.(Error("A Csound return missed an audio block. Restart playback to recalibrate.")),s=!1);const C=o.epoch==null?Z(m,k(n-t.currentTime,o)):w(m,Math.round(n*o.sampleRate)-o.epoch,o.sampleRate);return C&&r.inputMessage(C).catch(b=>{d||u?.(b)}),!!C}catch(C){u?.(C)}}}}async function R(t,c,g,I){const{Csound:i}=await B(async()=>{const{Csound:d}=await import("./csound-x_yNPkA3.js");return{Csound:d}},[],import.meta.url);I.throwIfAborted();let a,l,s,o=!1;async function r(){if(a=await i({useWorker:!0,useSAB:!1,autoConnect:!1}),o)return a.terminateInstance();if(await a.setOption("-m0d"),await a.setOption("--sample-accurate"),await a.setOption("-Wf"),await a.setOption("-ophase.wav"),await a.compileOrc(G(t.sampleRate)+c.orchestra))throw Error("Csound rejected this orchestra. Check the instrument code.");if(await a.readScore(g))throw Error("Csound rejected the score.");const d=new Promise(p=>a.once("renderEnded",p));if(await a.start())throw Error("Could not start the Csound render.");await d,await a.cleanup();const e=await a.fs.readFile("phase.wav");return t.decodeAudioData(e.buffer)}try{return await Promise.race([r(),new Promise((d,e)=>{s=()=>e(I.reason),I.addEventListener("abort",s,{once:!0}),l=setTimeout(()=>e(Error("Csound rendering timed out. Try a shorter range.")),3e4)})])}finally{o=!0,clearTimeout(l),I.removeEventListener("abort",s),await a?.terminateInstance()}}async function Y(t,c,g,I,i){const a=new Map;for(const l of I)for(const s of l){if(!s.csound)continue;const o=Z(s,s.start);if(!o)continue;const r=s.captured?s.clipId:s.trackId;a.has(r)||a.set(r,[]),a.get(r).push(o)}if(t.length*a.size*8>256*1024**2)throw Error("Shorten the range or use fewer Csound tracks to keep stereo returns under 256 MiB.");for(const[l,s]of a){i.throwIfAborted(),s.push("e "+t.length/t.sampleRate,"");const o=g.captures?.get(l),r=await R(t,o??g,s.join(`
`),i);i.throwIfAborted();const d=t.createBufferSource();d.buffer=r,d.connect(o?c.track(o.trackId,l):c.track(l)),d.start(0)}}export{z as openCsound,Y as renderCsound};
