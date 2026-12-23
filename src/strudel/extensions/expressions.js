import { parse } from 'pinned-acorn'
import { walk } from 'estree-walker'
import { validateProgram } from './processor.js'

// The fifteen stock ByteBeat expressions and conversion to 8-bit audio
// follow Strudel 507c85a, packages/superdough/{synth,worklets}.mjs.
// Copyright Strudel contributors, AGPL-3.0-or-later.
const stock = [
  '(t%255 >= t/255%255)*255',
  '(t*(t*8%60 <= 300)|(-t)*(t*4%512 < 256))+t/400',
  't', 't*(t >> 10^t)', 't&128', 't&t>>8',
  '((t%255+t%128+t%64+t%32+t%16+t%127.8+t%64.8+t%32.8+t%16.8)/3)',
  '((t%64+t%63.8+t%64.15+t%64.35+t%63.5)/1.25)',
  '(t&(t>>7)-t)',
  '(sin(t*PI/128)*127+127)',
  '((t^t/2+t+64*(sin((t*PI/64)+(t*PI/32768))+64))%128*2)',
  '((t^t/2+t+64*(cos >> 0))%127.85*2)',
  '((t^t/2+t+64)%128*2)',
  '(((t * .25)^(t * .25)/100+(t * .25))%128)*2',
  '((t^t/2+t+64)%7 * 24)',
]
export const bytebeatCount = stock.length
const aliases = new Map(Object.entries({
  add:'+', sub:'-', mul:'*', div:'/', pow:'**', mod:'%', int:'floor', tri:'triangle', sqr:'square',
  audioin:'input', '===':'==', '!==':'!=',
}))

function expression(source) {
  if (typeof source !== 'string' || !source.trim() || source.length > 4096)
    throw Error('Use an audio expression of up to 4,096 characters.')
  const {body} = parse('(' + source + '\n)', {ecmaVersion:2022})
  if (body.length !== 1 || !body[0].expression) throw Error('Use one numeric audio expression.')
  return body[0].expression
}

// Resolve Strudel placeholders as numbers, never by source substitution.
// The result is a flat DAG, with all references pointing strictly backward.
function builder(frequency, inputs = []) {
  const ops = []
  function emit(name, ...args) {
    if (ops.length >= 96) throw Error('Use up to 96 operations per audio expression.')
    return ops.push([aliases.get(name) ?? name, ...args]) - 1
  }
  const number = x => emit('constant',Number(x))
  const scope = new Map([['sFreq',number(frequency)], ['sGate',emit('gate')]])
  function body(node) {
    if (node.type !== 'BlockStatement') return read(node)
    for (const [index,statement] of node.body.entries()) {
      if (statement.type === 'VariableDeclaration') {
        for (const {id,init} of statement.declarations) {
          if (id.type !== 'Identifier' || !init || scope.has(id.name)) throw Error('Use distinct named audio signals.')
          scope.set(id.name,read(init))
        }
      } else if (index === node.body.length-1 && ['ReturnStatement','ExpressionStatement'].includes(statement.type))
        return read(statement.argument ?? statement.expression)
      else throw Error('Use signal declarations followed by one output expression.')
    }
    throw Error('Missing audio output.')
  }
  function read(node) {
    if (!node) throw Error('Missing audio expression.')
    if (node.type === 'Literal' && typeof node.value === 'number') return number(node.value)
    if (node.type === 'Identifier' && scope.has(node.name)) return scope.get(node.name)
    if (node.type === 'MemberExpression' && node.object.name === 'pat' && node.computed &&
        Number.isInteger(node.property.value) && node.property.value >= 0 && node.property.value < inputs.length)
      return number(inputs[node.property.value])
    const mathName = node.type === 'Identifier' ? node.name :
      node.type === 'MemberExpression' && !node.computed && node.object.name === 'Math' && node.property.name
    if (mathName && Object.hasOwn(Math,mathName) && typeof Math[mathName] === 'number') return number(Math[mathName])
    if (node.type === 'UnaryExpression') {
      const arg = read(node.argument)
      if (node.operator === '+') return arg
      if (['-', '~', '!'].includes(node.operator)) return emit(node.operator === '-' ? 'neg' : node.operator, arg)
    }
    if (node.type === 'BinaryExpression' || node.type === 'LogicalExpression')
      return emit(node.operator,read(node.left),read(node.right))
    if (node.type === 'ConditionalExpression')
      return emit('if',read(node.test),read(node.consequent),read(node.alternate))
    if (node.type === 'CallExpression' && node.arguments.length <= 4) {
      const fn = node.callee
      if (['ArrowFunctionExpression','FunctionExpression'].includes(fn.type) && !fn.params.length && !node.arguments.length)
        return body(fn.body)
      const member = fn.type === 'MemberExpression' && !fn.computed
      const name = member ? fn.property.name : fn.type === 'Identifier' ? fn.name : null
      const self = member && fn.object.name !== 'Math' ? read(fn.object) : undefined
      const args = node.arguments.map(arg => {
        if (self === undefined || arg.type !== 'ArrowFunctionExpression') return read(arg)
        const key = arg.params[0]?.name
        if (arg.params.length !== 1 || !key || scope.has(key)) throw Error('Use one distinct signal parameter.')
        scope.set(key,self)
        const output = body(arg.body)
        scope.delete(key)
        return output
      })
      if (self !== undefined) {
        if (name === 'out' && !args.length) return self
        if (self === scope.get('sGate')) {
          if (name === 'ad' && args.length === 2) return emit('adsr',...args,number(0),number(0))
          if (name === 'adsr') return emit('adsr',...args)
        }
        args.unshift(self)
      }
      if (name === 'n' && args.length === 1) return args[0]
      if (name) return emit(name,...args)
    }
    throw Error('Unsupported audio expression. Use numbers, signal operations and Math functions.')
  }
  function finish(output) {
    const program = {version:1,kind:'program',ops,output}
    validateProgram(program)
    return program
  }
  return { emit,number,read,body,scope,finish }
}

export function bytebeat(value, frequency, start) {
  const {byteBeatExpression,byteBeatStartTime,n=0} = value
  const index = ((Math.trunc(n) % stock.length) + stock.length) % stock.length
  const {emit,number,read,scope,finish} = builder(frequency)
  const scale = number(256 * frequency)
  const offset = byteBeatStartTime == null ? 256 * frequency * start : Math.floor(byteBeatStartTime)
  scope.set('t',emit('+',emit('*',scale,emit('time')),number(offset)))
  // One stock preset shifts the Math.cos function itself, which JS coerces to zero.
  const source = byteBeatExpression ?? (index === 11 ? stock[index].replace('cos >> 0','0') : stock[index])
  const result = read(expression(source))
  return {...finish(emit('*',emit('-',emit('/',emit('&',result,number(255)),number(127.5)),number(1)),number(.2))),
    bytebeat:true}
}

export function kabel(source, inputs, frequency) {
  if (!Array.isArray(inputs) || inputs.length > 64) throw Error('Use up to 64 Kabelsalat inputs.')
  const graph = builder(frequency,inputs)
  return graph.finish(graph.read(expression(source)))
}

// A bounded worklet accepts an input sample, note-relative time in seconds,
// frequency and gate. Only the numeric expression is lowered to the processor.
export function workletFormula(callback) {
  if (typeof callback !== 'function') throw Error('Use registerWorklet(name, (input, time, frequency, gate) => sample).')
  const fn = expression(Function.prototype.toString.call(callback))
  if (!['ArrowFunctionExpression','FunctionExpression'].includes(fn.type) || fn.async || fn.generator ||
      fn.params.length > 4 || fn.params.some(p => p.type !== 'Identifier'))
    throw Error('Use up to four numeric worklet parameters.')
  return frequency => {
    const {scope,emit,body,finish} = builder(frequency)
    const registers = [emit('input'), emit('time'), scope.get('sFreq'), scope.get('sGate')]
    scope.set('sampleRate',emit('rate'))
    scope.set('currentFrame',emit('frame'))
    fn.params.forEach(({name},i) => scope.set(name,registers[i]))
    return finish(body(fn.body))
  }
}

// Standard, stateless mono AudioWorkletProcessor form. Parse the loop and
// extract its sample expression, never instantiate or run the supplied class.
// Support one output channel, one optional input and the frequency parameter.
export function processorFormula(Processor) {
  const unsupported = () => {
    throw Error('Use a stateless process(inputs, outputs) with one loop over outputs[0][0] and return true.')
  }
  if (typeof Processor !== 'function') unsupported()
  const node = expression(Function.prototype.toString.call(Processor))
  if (node.type !== 'ClassExpression' || node.superClass?.name !== 'AudioWorkletProcessor' ||
      node.body.body.length !== 1) unsupported()
  const [method] = node.body.body
  const fn = method.value
  if (method.type !== 'MethodDefinition' || method.key.name !== 'process' || method.static || method.computed ||
      fn.async || fn.generator || fn.params.length < 2 || fn.params.length > 3 ||
      fn.params.some(p=>p.type !== 'Identifier')) unsupported()
  const [input,output,parameters] = fn.params.map(p=>p.name)
  const statements = fn.body.body
  const loop = statements.at(-2)
  if (statements.at(-1)?.type !== 'ReturnStatement' || statements.at(-1).argument?.value !== true ||
      loop?.type !== 'ForStatement' || loop.init?.type !== 'VariableDeclaration' ||
      loop.init.declarations.length !== 1) unsupported()
  const [{id,init}] = loop.init.declarations
  const index = id.name
  const zero = n => n?.type === 'MemberExpression' && n.computed && n.property.value === 0
  const names = new Map()
  function channel(n) {
    if (n?.type === 'Identifier') return names.get(n.name)
    if (zero(n) && zero(n.object)) return n.object.object.name
  }
  for (const declaration of statements.slice(0,-2)) {
    if (declaration.type !== 'VariableDeclaration') unsupported()
    for (const {id,init} of declaration.declarations) {
      const bus = channel(init)
      if (!id.name || (bus !== input && bus !== output)) unsupported()
      names.set(id.name,bus)
    }
  }
  if (!index || init?.value !== 0 || loop.test?.operator !== '<' || loop.test.left?.name !== index ||
      loop.test.right?.property?.name !== 'length' || loop.test.right.computed ||
      channel(loop.test.right.object) !== output || loop.update?.operator !== '++' ||
      loop.update.argument?.name !== index) unsupported()
  const lines = loop.body.type === 'BlockStatement' ? loop.body.body : [loop.body]
  const write = lines.at(-1)?.expression
  const sample = n => n?.type === 'MemberExpression' && n.computed && n.property.name === index
  if (write?.operator !== '=' || !sample(write.left) || channel(write.left.object) !== output) unsupported()
  const body = {type:'BlockStatement',body:[...lines.slice(0,-1),{type:'ReturnStatement',argument:write.right}]}
  walk(body,{
    enter(n) {
      if (sample(n) && channel(n.object) === input) this.replace({type:'Identifier',name:'__phaseInput'})
      if (parameters && zero(n) && n.object.object?.name === parameters && n.object.property?.name === 'frequency')
        this.replace({type:'Identifier',name:'sFreq'})
    },
  })
  return frequency => {
    const graph = builder(frequency)
    const {scope,emit,number} = graph
    const frame = emit('frame')
    const i = emit('%',frame,number(128))
    scope.set(index,i)
    scope.set('currentFrame',emit('-',frame,i))
    scope.set('sampleRate',emit('rate'))
    scope.set('currentTime',emit('/',scope.get('currentFrame'),scope.get('sampleRate')))
    scope.set('__phaseInput',emit('input'))
    return graph.finish(graph.body(body))
  }
}
