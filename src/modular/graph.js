import { parse as parseMini } from '../strudel/upstream/mini/krill-parser.js'
import { effect, effects, newDesign, destinations } from '../workshop/model.js'
import { newPatch, validatePatch } from '../synthPatches.js'

const music='music', visual='visual', sound='sound'
const text=(label,value)=>({label,value})
const number=(label,value,min,max,step=.01)=>({label,value,min,max,step})
const list=(label,value,options)=>({label,value,options})
const spec=(label,kind,inputs,fields={})=>({label,kind,inputs,fields})
const operation=(label,field)=>spec(label,music,[music],field?{value:field}:{})
const amount=number('Amount',.35,0,1)
const factor=number('Factor',2,.125,16,.125)
const chords='<[c3,eb3,g3] [ab2,c3,eb3] [eb3,g3,bb3] [bb2,d3,f3]>'
export const types={
  note:spec('Notes',music,[],{value:text('Notes','c3 eb3 g3 bb3')}),
  s:spec('Drums',music,[],{value:text('Rhythm','bd ~ [~ bd] sd')}),
  chords:spec('Chords',music,[],{value:text('Progression',chords)}),
  pad:spec('Generative pad',music,[],{value:text('Progression',chords),chance:number('Drop chance',.15,0,.95)}),
  voice:operation('Sound',text('Sound name','triangle')),
  n:spec('Degrees',music,[],{value:text('Values','0 2 4 6')}),
  midi:spec('MIDI note',music,[],{value:number('Note',60,0,127,1)}),
  silence:spec('Silence',music,[]),
  scale:operation('Scale',text('Scale','c:minor')),
  bank:operation('Bank',text('Bank','tr909')),
  struct:operation('Rhythm mask',text('Rhythm','x ~ x ~')),
  layer:operation('Live layer ($:)'),
  attack:operation('Attack',number('Seconds',.01,0,30,.001)),
  decay:operation('Decay',number('Seconds',.2,0,30,.001)),
  sustain:operation('Sustain',amount),
  release:operation('Release',number('Seconds',.5,0,30,.001)),
  hpf:operation('High-pass',number('Cutoff (Hz)',240,20,20000,10)),
  lpq:operation('Resonance',number('Q',1,0,30)),
  delaytime:operation('Delay time',number('Seconds',.25,0,4,.001)),
  delayfeedback:operation('Delay feedback',number('Feedback',.3,0,.99)),
  degradeBy:operation('Drop chance',amount),
  orbit:operation('Orbit',number('Bus',0,0,15,1)),
  speed:operation('Speed',number('Rate',1,-16,16)),
  clip:operation('Clip length',number('Factor',1,0,16)),
  gain:operation('Gain',number('Gain',.65,0,2)),
  room:operation('Room',amount),delay:operation('Delay',amount),
  lpf:operation('Low-pass',number('Cutoff (Hz)',1800,40,20000,10)),
  pan:operation('Pan',number('Pan',.5,0,1)),fast:operation('Faster',factor),slow:operation('Slower',factor),
  transpose:operation('Transpose',number('Semitones',7,-48,48,1)),rev:operation('Reverse'),
  stack:spec('Stack',music,[music,music]),cat:spec('Alternate',music,[music,music]),
  patch:spec('Lab source',sound,[],{value:text('Patch','')}),
  effect:spec('Lab effect',sound,[sound],{value:list('Effect','chorus',Object.keys(effects)),amount}),
  route:spec('Modulation',sound,[sound],{value:list('Modulator','lfo',['lfo','env','env2','env3','random','steps','velocity']),
    target:list('Destination','cutoff',Object.keys(destinations)),amount:number('Depth',.45,-1,1)}),
  instrument:spec('Play patch',music,[music,sound]),
  osc:spec('Oscillator',visual,[],{value:number('Frequency',12,1,120,.5)}),
  noise:spec('Noise',visual,[],{value:number('Scale',3,.1,100,.1)}),
  shape:spec('Shape',visual,[],{value:number('Sides',5,3,48,1)}),
  kaleid:spec('Kaleidoscope',visual,[visual],{value:number('Segments',6,1,32,1)}),
  rotate:spec('Rotate',visual,[visual],{value:number('Angle',.5,-6.28,6.28)}),
  hue:spec('Hue',visual,[visual],{value:number('Shift',.4,-1,1)}),
  blend:spec('Blend',visual,[visual,visual],{value:amount}),
  modulate:spec('Displace',visual,[visual,visual],{value:amount}),
  play:spec('Pattern out',null,[music]),screen:spec('Hydra out',null,[visual]),
}
export const palette={
  Patterns:['note','s','n','midi','chords','pad','voice','bank','scale','struct','silence','stack','cat','layer','play'],
  Transform:['fast','slow','rev','transpose','degradeBy','clip','speed','gain','pan','lpf','hpf','lpq','room','delay',
    'delaytime','delayfeedback','attack','decay','sustain','release','orbit'],
  'Sound Lab':['patch','effect','route','instrument'],
  Hydra:['osc','noise','shape','kaleid','rotate','hue','blend','modulate','screen'],
}
export function node(id,type,x,y,inputs=[],params={}) {
  const def=types[type]
  return {id,type,x,y,inputs:def.inputs.map((_,i)=>inputs[i]??null),
    params:Object.fromEntries(Object.entries(def.fields).map(([k,f])=>[k,params[k]??f.value]))}
}

const validId=n=>Number.isInteger(n)&&n>0&&n<1e8
const validObject=value=>value && Object.getPrototypeOf(value)===Object.prototype
const bounded=(n,max)=>Number.isFinite(n)&&n>=0&&n<=max
export function checkNodes(nodes) {
  if(!Array.isArray(nodes)||nodes.length>64) throw Error('Use up to 64 nodes per canvas.')
  const index=new Map()
  for(const n of nodes) {
    if(!validObject(n)||!validId(n.id)||index.has(n.id)||!Object.hasOwn(types,n.type)||typeof n.type!=='string'||
        !bounded(n.x,6000)||!bounded(n.y,4000)||!Array.isArray(n.inputs)||!validObject(n.params)||
        Object.keys(n).length!==6) throw Error('Invalid node or position.')
    const def=types[n.type]
    if(n.inputs.length!==def.inputs.length||Object.keys(n.params).length!==Object.keys(def.fields).length)
      throw Error('Invalid node fields.')
    for(const [k,f] of Object.entries(def.fields)) {
      const v=n.params[k]
      if(typeof f.value==='number'?(!Number.isFinite(v)||v<f.min||v>f.max||(f.step===1&&!Number.isInteger(v))):
        (typeof v!=='string'||v.length>1024||f.options&&!f.options.includes(v)))
        throw Error('Check '+def.label+' · '+f.label)
    }
    index.set(n.id,n)
  }
  const done=new Set(), pending=new Set()
  function visit(n) {
    if(done.has(n.id)) return
    if(pending.has(n.id)) throw Error('Disconnect the loop before linking these nodes.')
    pending.add(n.id)
    n.inputs.forEach((id,i)=>{
      if(id==null) return
      const upstream=index.get(id)
      if(!upstream || types[upstream.type].kind!==types[n.type].inputs[i]) throw Error('Choose a compatible input.')
      visit(upstream)
    })
    pending.delete(n.id)
    done.add(n.id)
  }
  for(const n of nodes) visit(n)
  for(const type of ['play','screen']) if(nodes.filter(n=>n.type===type).length>1)
    throw Error('Use one '+types[type].label+' node.')
  return index
}

export function checkCanvas(graph) {
  if(!validObject(graph)||graph.version!==1||Object.keys(graph).length!==3||
    typeof graph.printed!=='string'||graph.printed.length>65536) throw Error('Invalid modular pattern.')
  checkNodes(graph.nodes)
}

export function checkLibrary(groups) {
  if(!Array.isArray(groups)||groups.length>32) throw Error('Save up to 32 node groups per project.')
  const names=new Set()
  for(const g of groups) {
    if(!validObject(g)||Object.keys(g).length!==3||typeof g.name!=='string'||!g.name.trim()||g.name.length>48||
       names.has(g.name)||!checkNodes(g.nodes).has(g.root)||g.nodes.some(n=>!types[n.type].kind)) throw Error('Invalid node group.')
    names.add(g.name)
  }
}

export function branch(nodes,id,name) {
  const byId=checkNodes(nodes), wanted=new Set()
  function reach(id) {
    if(!id||wanted.has(id)) return
    wanted.add(id)
    byId.get(id).inputs.forEach(reach)
  }
  reach(id)
  const group={name,root:id,nodes:nodes.filter(n=>wanted.has(n.id))}
  checkLibrary([group])
  return structuredClone(group)
}
export function pasteGroup(nodes,group,x,y) {
  checkLibrary([group])
  const start=Math.max(0,...nodes.map(n=>n.id))+1
  const ids=new Map(group.nodes.map((n,i)=>[n.id,start+i]))
  const left=Math.min(...group.nodes.map(n=>n.x)),top=Math.min(...group.nodes.map(n=>n.y))
  const pasted=group.nodes.map(n=>({...n,id:ids.get(n.id),params:{...n.params},
    x:x+n.x-left,y:y+n.y-top,inputs:n.inputs.map(i=>ids.get(i)??null)}))
  const next=[...nodes,...pasted]
  checkNodes(next)
  return {nodes:next,selected:ids.get(group.root)}
}

// Validate card edits with the same grammar as imported mini-notation, without
// constructing a Strudel pattern. Avoid reparsing every field on each drag.
const verifiedMini=new Set()
export function miniLiteral(value) {
  if(!value.trim())throw Error('Enter a mini-notation pattern.')
  const invalid=value.search(/[^a-zA-Z0-9_#.,:\s~<>*+/?|%()!\[\]{}@^=\-]/)
  if(invalid!==-1)throw Object.assign(Error('Unexpected '+JSON.stringify(value[invalid])+' in mini-notation.'),{offset:invalid+1})
  if(!verifiedMini.has(value)) {
    try { parseMini('"'+value+'"') } catch(err) {
      const offset=err.location?.start.offset??0
      const reason=err.found==='"'?'Check for an unfinished group or missing closing bracket.':err.message
      throw Object.assign(Error('Invalid mini-notation: '+reason),{offset})
    }
    if(verifiedMini.size>=128)verifiedMini.delete(verifiedMini.values().next().value)
    verifiedMini.add(value)
  }
  return JSON.stringify(value)
}

// One plain, single-quoted token is a Strudel atom. Requoting 'bd:2'
// as mini-notation would turn it into a different sound plus a sample index.
const literal=value=>/^'[\w:#.-]+'$/.test(value)?value:miniLiteral(value)

// Only names from the fixed node catalogue become method calls. No source
// strings from the document are evaluated when opening or inspecting a graph.
export function compileGraph(nodes,patches=[],slug='canvas_voice') {
  const index=checkNodes(nodes), cache=new Map(), layerOutputs=new Set()
  if(!/^[a-z][a-z0-9_]{0,95}$/.test(slug)) throw Error('Invalid patch name.')
  let patch,patchId
  function build(id) {
    if(cache.has(id)) return cache.get(id)
    const n=index.get(id)
    if(!n) throw Error('Connect the empty input to finish this path.')
    const [a,b]=n.inputs.map(build)
    const {type,params:{value:raw,amount,chance,target}}=n
    const value=Object.is(raw,-0)?'-0':raw
    let result
    // A $: label registers a distinct live layer. Keep layers as statements
    // all the way to Pattern out, never apply a method to just the last line.
    const layers=n.inputs.filter(input=>layerOutputs.has(input)).length
    if(layers&&type!=='play'&&(type!=='stack'||layers!==2))
      throw Error('Apply effects before Live layer ($:). Stack only other live layers after it, then connect to Pattern out.')
    if(type==='layer'||layers)layerOutputs.add(id)
    switch(type) {
      case 'layer':result='$: '+a;break
      case 'silence':result='silence';break
      case 'midi':result='note('+value+')';break
      case 'n':result='n('+literal(value)+')';break
      case 'bank':case 'struct':case 'scale':result=a+'.'+type+'('+literal(value)+')';break
      case 'play':case 'screen':result=a;break
      case 'note':case 'chords':result='note('+literal(value)+')';break
      case 'pad':result='note('+literal(value)+').slow(2).attack(0.3).release(1.2).degradeBy('+chance+')';break
      case 's':result='s('+literal(value)+')';break
      case 'voice':result=a+'.s('+literal(value)+')';break
      case 'stack':case 'cat':result=layers?a+'\n'+b:type+'('+a+', '+b+')';break
      case 'transpose':result=a+'.add(note('+value+'))';break
      case 'rev':result=a+'.rev()';break
      case 'osc':case 'noise':case 'shape':result=type+'('+value+')';break
      case 'blend':case 'modulate':result=a+'.'+type+'('+b+', '+value+')';break
      case 'patch':{
        const source=value?patches.find(p=>p.slug===value):newPatch('Canvas voice')
        if(!source) throw Error('Choose an available Sound Lab patch.')
        result=structuredClone(source)
        result.design??=newDesign()
        break
      }
      case 'effect':{
        result=structuredClone(a)
        const id=1+Math.max(0,...result.design.rack.map(f=>f.id))
        result.design.rack.push({...effect(value,id),mix:amount})
        break
      }
      case 'route':{
        result=structuredClone(a)
        result.design.routes.push({source:value,target,amount})
        break
      }
      case 'instrument':
        if(patchId && patchId!==n.inputs[1]) throw Error('Use one shared Sound Lab chain per pattern.')
        patchId=n.inputs[1]
        patch=validatePatch({...b,name:'Canvas voice',slug})
        result=a+'.s("'+slug+'")'
        break
      default:result=a+'.'+type+'('+value+')'
    }
    if(typeof result==='string'&&result.length>32000) throw Error('Reduce the number of repeated branches.')
    cache.set(id,result)
    return result
  }
  const audio=nodes.find(n=>n.type==='play'), video=nodes.find(n=>n.type==='screen')
  if(!audio&&!video) throw Error('Add Pattern out or Hydra out.')
  const music=audio?build(audio.id):''
  const visuals=video?'await initHydra()\n'+build(video.id)+'.out()\n':''
  const source=visuals+(music||'silence')
  return {source,music,patch,visuals,unused:nodes.filter(n=>!cache.has(n.id)).length}
}
