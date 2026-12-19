import { parse } from 'pinned-acorn'
import { checkNodes, compileGraph, node, types } from './graph.js'

export const lessons=[
  {name:'Glass steps',steps:['Select Notes and change the last pitch.','Choose Faster and try a factor of 3.','Audition, then add the pattern and edit its Strudel.'],
    nodes:[node(1,'note',24,80),node(2,'voice',204,80,[1]),node(3,'fast',384,80,[2]),node(4,'play',564,80,[3])]},
  {name:'Tidal pads',steps:['Edit the chords or raise Drop chance.','Change the LFO destination to pan.','Change the chorus mix and save the new voice to Sound Lab with the pattern.'],
    nodes:[node(1,'pad',24,24),node(2,'patch',24,163),node(3,'route',204,163,[2]),node(4,'effect',384,163,[3]),
      node(5,'instrument',564,49,[1,4]),node(6,'play',740,49,[5])]},
  {name:'Cross rhythms',steps:['Edit the Drums rhythm.','Change the upper pattern or swap Stack for Alternate.','Save the Stack as a group to reuse in a new pattern.'],
    nodes:[node(1,'s',24,24,[],{value:'hh*3'}),node(2,'s',24,158),node(3,'stack',217,84,[1,2]),
      node(4,'room',400,84,[3]),node(5,'play',580,84,[4])]},
  {name:'Prism',steps:['Select Oscillator and change Frequency.','Change the kaleidoscope segment count.','Add the pattern. Press Play in Live and review the code to see Hydra.'],
    nodes:[node(1,'chords',24,24),node(2,'gain',204,24,[1]),node(3,'play',384,24,[2]),
      node(4,'osc',24,164),node(5,'kaleid',204,164,[4]),node(6,'hue',384,164,[5]),node(7,'screen',564,164,[6])]},
  {name:'Glass circuit',steps:['Toggle pitches on the pad or change its scale.','Try a different waveform, cutoff or room amount.','Audition the circuit and save it as a pattern.'],
    nodes:[node(1,'note',30,20,[],{value:'c4 g4 [eb4,ab4] d4 c5 g4 [eb4,f4] d4'}),
      node(2,'voice',456,48,[1]),node(3,'lpf',724,48,[2],{value:1850}),
      node(4,'room',456,260,[3],{value:.27}),node(5,'play',724,260,[4])]},
]

export function layout(nodes) {
  const index=checkNodes(nodes)
  const depth=new Map(), rows=new Map()
  function layer(id){
    if(!depth.has(id)) depth.set(id,1+Math.max(-1,...index.get(id).inputs.filter(Boolean).map(layer)))
    return depth.get(id)
  }
  return nodes.map(n=>{
    const column=layer(n.id),row=rows.get(column)??0
    rows.set(column,row+1)
    return {...n,x:24+column%32*180,y:24+(row%32)*118+Math.floor(column/32)*130}
  })
}

// Conversion is opt-in and all-or-nothing. Parse a tiny call grammar,
// never run input text or silently discard a helper, hook or expression.
export function fromCode(source) {
  const unsupported=()=>{throw Error('This code needs the editor. Try a literal note or drum pattern with effects, stack or cat. The original stays intact.')}
  if(typeof source!=='string'||source.length>65536) unsupported()
  let body
  try { body=parse(source,{ecmaVersion:2022,sourceType:'module'}).body }
  catch {return unsupported()}
  const nodes=[]
  function add(type,inputs=[],value) {
    if(nodes.length>=64) unsupported()
    const id=nodes.length+1
    nodes.push(node(id,type,0,0,inputs,{value}))
    return id
  }
  function number(e){
    if(e?.type==='UnaryExpression'&&e.operator==='-'&&e.argument.type==='Literal') return -number(e.argument)
    if(e?.type!=='Literal'||typeof e.value!=='number') unsupported()
    return e.value
  }
  function string(e) {
    if(e?.type!=='Literal'||typeof e.value!=='string'||(e.raw.startsWith("'")&&!/^[\w:#.-]+$/.test(e.value))) unsupported()
    return e.value
  }
  function read(e,depth=0) {
    if(depth>60||e?.type!=='CallExpression'||e.optional) unsupported()
    const args=e.arguments,callee=e.callee
    const nested=v=>read(v,depth+1)
    if(callee.type==='Identifier') {
      const name=callee.name
      if(['note','s','sound'].includes(name)&&args.length===1)
        return add(name==='note'?'note':'s',[],string(args[0]))
      if(['stack','cat'].includes(name)&&args.length===2) return add(name,args.map(nested))
      if(['osc','noise','shape'].includes(name)&&args.length===1) return add(name,[],number(args[0]))
      unsupported()
    }
    if(callee.type!=='MemberExpression'||callee.computed||callee.optional) unsupported()
    const key=callee.property.name
    const input=nested(callee.object)
    if(key==='rev'&&!args.length) return add('rev',[input])
    if(['blend','modulate'].includes(key)&&args.length===2) return add(key,[input,nested(args[0])],number(args[1]))
    if(args.length!==1) unsupported()
    if(key==='s'||key==='sound') return add('voice',[input],string(args[0]))
    if(['gain','room','delay','lpf','pan','fast','slow','kaleid','rotate','hue'].includes(key))
      return add(key,[input],number(args[0]))
    if(key==='add'&&args[0].type==='CallExpression'&&args[0].callee.name==='note'&&args[0].arguments.length===1)
      return add('transpose',[input],number(args[0].arguments[0]))
    unsupported()
  }
  if(body[0]?.expression?.type==='AwaitExpression'){
    const init=body.shift().expression.argument, out=body.shift()?.expression
    if(init.type!=='CallExpression'||init.callee.name!=='initHydra'||init.arguments.length||
       out?.type!=='CallExpression'||out.callee.computed||out.callee.property?.name!=='out'||out.arguments.length) unsupported()
    add('screen',[read(out.callee.object)])
  }
  if(body.length!==1 || body[0].type!=='ExpressionStatement') unsupported()
  const expr=body[0].expression
  if(expr.type!=='Identifier'||expr.name!=='silence'||!nodes.length) add('play',[read(expr)])
  compileGraph(nodes)
  return layout(nodes)
}

export function attach(nodes,source,target,slot) {
  const next=nodes.map(n=>n.id===target?{...n,inputs:n.inputs.map((old,i)=>i===slot?source:old)}:n)
  checkNodes(next)
  return next
}

export function insertNode(nodes,type,selected,x,y) {
  const id=Math.max(0,...nodes.map(n=>n.id))+1
  const before=nodes.find(n=>n.id===selected)
  const input=before&&types[before.type].kind
  const index=types[type].inputs.indexOf(input)
  const next=node(id,type,x,y)
  let result=nodes
  if(index>=0) {
    next.inputs[index]=before.id
    if(types[type].kind===input)
      result=nodes.map(n=>({...n,inputs:n.inputs.map(i=>i===selected?id:i)}))
  }
  result=[...result,next]
  checkNodes(result)
  return {nodes:result,selected:id}
}
