import { getLineInfo, parse } from 'pinned-acorn'
import { checkNodes, compileGraph, miniLiteral, node, types } from './graph.js'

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

// Parse only the static calls we can rebuild. Never evaluate code or drop
// statements, labels, callbacks or arguments to manufacture a playable graph.
// Aliases registered against the very same controls in the pinned runtime.
const aliases = {
  att:'attack',dec:'decay',sus:'sustain',rel:'release',cutoff:'lpf',ctf:'lpf',lp:'lpf',
  resonance:'lpq',hcutoff:'hpf',hp:'hpf',delayfb:'delayfeedback',dfb:'delayfeedback',
  delayt:'delaytime',dt:'delaytime',
}
const numericMethods = new Set([
  'gain','room','delay','lpf','pan','fast','slow','kaleid','rotate','hue',
  'attack','decay','sustain','release','hpf','lpq','delaytime','delayfeedback',
  'degradeBy','orbit','speed','clip',
])
export function fromCode(source) {
  function fail(at,reason) {
    const offset=typeof at==='number'?at:at?.start??0
    const loc=getLineInfo(typeof source==='string'?source:'',offset)
    const line=loc.line, column=loc.column+1
    throw Object.assign(Error('Line '+line+', column '+column+': '+reason),{line,column})
  }
  if(typeof source!=='string'||source.length>65536)fail(0,'Use a Strudel source file of up to 65536 characters.')
  let body
  const comments=[]
  try {
    body=parse(source,{ecmaVersion:2022,sourceType:'module',onComment:comments}).body
  } catch(e) {
    fail(e.pos??0,'Syntax error: '+e.message.replace(/ \(\d+:\d+\)$/,'')+'. Check the surrounding quotes and brackets.')
  }
  const disabled=comments.find(c=>c.value.trim().startsWith('mini-off'))
  if(disabled)fail(disabled,'The mini-off directive changes how strings play. Keep this file in the code editor.')
  const nodes=[]
  const snippet=e=>'“'+source.slice(e.start,Math.min(e.end,e.start+48)).replace(/\s+/g,' ')+(e.end-e.start>48?'…':'')+'”'
  function add(at,type,inputs=[],value) {
    if(nodes.length>=64)fail(at,'This graph needs more than 64 nodes. Split the pattern into smaller files.')
    const id=nodes.length+1, def=types[type]
    inputs.forEach((input,i)=>{
      if(types[nodes[input-1].type].kind!==def.inputs[i])
        fail(at,def.label+' expects a '+def.inputs[i]+' input. Keep Hydra and music chains separate.')
    })
    nodes.push(node(id,type,0,0,inputs,{value}))
    return id
  }
  function count(at,args,n) {
    if(args.length!==n)fail(at,snippet(at)+' needs '+n+' argument'+(n===1?'':'s')+' in Nodes. Found '+args.length+'.')
  }
  function number(e,type,method=type) {
    const {min,max,step}=types[type].fields.value
    const signed=e.type==='UnaryExpression'&&['-','+'].includes(e.operator)
    const arg=signed?e.argument:e
    const value=arg.type==='Literal'&&typeof arg.value==='number'?arg.value*(signed&&e.operator==='-'?-1:1):NaN
    if(!Number.isFinite(value)||value<min||value>max||step===1&&!Number.isInteger(value))
      fail(e,types[type].label+' ('+method+'()) needs a literal '+(step===1?'integer':'number')+' from '+min+' to '+max+'. Found '+snippet(e)+'.')
    return value
  }
  function string(e,name) {
    let value
    if(e.type==='TemplateLiteral'){
      if(e.expressions.length)fail(e.expressions[0],'Nodes cannot interpolate '+snippet(e.expressions[0])+'. Use a static pattern in '+name+'().')
      value=e.quasis[0].value.raw
    } else if(e.type==='Literal'&&typeof e.value==='string') {
      value=e.value
      if(e.raw.startsWith("'")) {
        if(!/^[\w:#.-]+$/.test(value))
          fail(e,'Single quotes in '+name+'() denote one literal value. Use double quotes for mini-notation.')
        if(value.length>1022)fail(e,name+'() accepts up to 1024 characters including single quotes.')
        return "'"+value+"'"
      }
    } else fail(e,name+'() needs a literal pattern string. Found '+snippet(e)+'.')
    if(value.length>1024)fail(e,name+'() accepts up to 1024 characters per node.')
    try { miniLiteral(value) } catch(err) {
      // Offsets include the opening quote. Escapes and CRLF can change the
      // source length, so point at the literal when offsets cannot be mapped.
      const raw=source.slice(e.start+1,e.end-1)
      fail(e.start+(raw===value?err.offset??0:0),name+'(): '+err.message)
    }
    return value
  }
  function combine(at,parts) {
    return parts.reduce((a,b)=>add(at,'stack',[a,b]))
  }
  function read(e,depth=0) {
    if(depth>=64)fail(e,'This chain needs more than 64 nodes. Split it into smaller patterns.')
    if(e.type==='Identifier'&&e.name==='silence')return add(e,'silence')
    if(e.type!=='CallExpression'||e.optional)
      fail(e,'Cannot convert '+snippet(e)+' to a pattern. Begin with a literal note(), s() or n() call.')
    const {arguments:args,callee}=e
    const nested=v=>read(v,depth+1)
    if(callee.type==='Identifier') {
      const name=callee.name
      if(['note','s','sound','n'].includes(name)) {
        count(callee,args,1)
        if(name==='note'&&(args[0].type==='UnaryExpression'||typeof args[0].value==='number'))
          return add(callee,'midi',[],number(args[0],'midi'))
        return add(callee,name==='sound'?'s':name,[],string(args[0],name))
      }
      if(name==='stack') {
        if(args.length<2)fail(callee,'Use stack() with at least two patterns, or use the single pattern directly.')
        return combine(callee,args.map(nested))
      }
      if(name==='cat') {
        if(args.length!==2)fail(callee,'Nodes supports cat() with two patterns. Nesting more would change the cycle lengths.')
        return add(callee,'cat',args.map(nested))
      }
      if(['osc','noise','shape'].includes(name)) {
        count(callee,args,1)
        return add(callee,name,[],number(args[0],name))
      }
      if(['setcpm','setcps','setbpm'].includes(name))
        fail(callee,name+'() changes the project clock. Set the tempo in the transport or keep the setup in the editor.')
      fail(callee,'No node for '+snippet(callee)+'(). Keep helper functions in the editor or use literal pattern calls.')
    }
    if(callee.type!=='MemberExpression'||callee.computed||callee.optional)
      fail(callee,'Computed or dynamic calls like '+snippet(callee)+' cannot map to a fixed node. Use a method such as .gain(0.5).')
    const at=callee.property, key=Object.hasOwn(aliases,at.name)?aliases[at.name]:at.name
    if(!args.length&&['s','sound','note','n'].includes(key)&&
      (callee.object.type==='TemplateLiteral'||callee.object.raw?.startsWith('"')))
      return add(at,key==='sound'?'s':key,[],string(callee.object,key))
    const input=nested(callee.object)
    if(key==='stack'&&args.length)return combine(at,[input,...args.map(nested)])
    if(key==='cat'){
      count(at,args,1)
      return add(at,'cat',[input,nested(args[0])])
    }
    if(key==='rev') {
      count(at,args,0)
      return add(at,'rev',[input])
    }
    if(key==='blend'||key==='modulate') {
      count(at,args,2)
      return add(at,key,[input,nested(args[0])],number(args[1],key))
    }
    if(['s','sound','scale','struct','bank'].includes(key)) {
      count(at,args,1)
      return add(at,key==='s'||key==='sound'?'voice':key,[input],string(args[0],key))
    }
    if(numericMethods.has(key)) {
      count(at,args,1)
      return add(at,key,[input],number(args[0],key,at.name))
    }
    if(key==='add') {
      count(at,args,1)
      const arg=args[0]
      if(arg.type!=='CallExpression'||arg.callee.name!=='note'||arg.arguments.length!==1)
        fail(arg,'Transpose needs .add(note(semitones)), for example .add(note(7)).')
      return add(at,'transpose',[input],number(arg.arguments[0],'transpose'))
    }
    fail(at,'Nodes does not support .'+key+'(). Keep this method in the code editor.')
  }
  // Acorn already consumes a normal semicolon after a call. The bundled
  // transpiler returns silence for a final, separate EmptyStatement. Labels
  // are registered independently, so an extra separator is harmless there.
  const last=body.at(-1)
  body=body.filter(statement=>statement.type!=='EmptyStatement')
  if(body[0]?.expression?.type==='AwaitExpression'){
    const init=body.shift().expression.argument, out=body.shift()?.expression
    if(init.type!=='CallExpression'||init.callee.name!=='initHydra'||init.arguments.length)
      fail(init,'Only await initHydra() without arguments is supported. Found '+snippet(init)+'.')
    if(out?.type!=='CallExpression'||out.callee.computed||out.callee.property?.name!=='out'||out.arguments.length)
      fail(out??init,'Follow initHydra() with a visual chain ending in .out().')
    add(out,'screen',[read(out.callee.object)])
  }
  if(!body.length)fail(source.length,'Add a literal pattern such as s("bd sd") or use silence after a Hydra output.')
  const labeled=body[0].type==='LabeledStatement'
  if(!labeled&&last.type==='EmptyStatement'&&body.length===1&&body[0].type==='ExpressionStatement')
    fail(last,'An extra trailing semicolon makes Strudel return silence. Remove the extra semicolon to import the pattern.')
  const parts=body.map((statement,i)=>{
    if(statement.type==='VariableDeclaration'||statement.type==='FunctionDeclaration'||statement.type==='ClassDeclaration')
      fail(statement,'Nodes cannot resolve the helper '+snippet(statement.declarations?.[0]?.id??statement.id??statement)+'. Use literal values or keep the definition in the code editor.')
    if(statement.type==='LabeledStatement') {
      if(statement.label.name!=='$')fail(statement.label,'The label '+snippet(statement.label)+' can control live layers. Use $: for anonymous layers or keep named layers in the editor.')
      if(!labeled)fail(statement,'Do not mix labeled and unlabeled patterns. Use $: on each layer.')
      const expr=statement.body.expression
      if(!expr)fail(statement.body,'Follow $: with a single pattern expression.')
      return add(statement,'layer',[read(expr)])
    }
    if(statement.type!=='ExpressionStatement')fail(statement,'Unsupported statement '+snippet(statement)+'. Use a single pattern expression.')
    if(i||labeled)fail(statement,'Additional statement '+snippet(statement)+'. Use stack() or a separate $: label on each pattern.')
    const expr=statement.expression
    if(expr.type==='Identifier'&&expr.name==='silence'&&nodes.length)return null
    return read(expr)
  })
  if(parts[0])add(body[0],'play',[combine(body[0],parts)])
  try {
    compileGraph(nodes)
    return layout(nodes)
  } catch(err) { fail(body[0],err.message) }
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
