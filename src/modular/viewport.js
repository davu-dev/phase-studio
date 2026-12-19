import {tileSize} from './circuit.js'
import {types} from './graph.js'
import {attach,insertNode} from './patterns.js'

export const width=150, height=83
export const minZoom=.03, maxZoom=2.5
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v))
export const nodePosition=(x,y)=>({x:clamp(Math.round(x),0,6000),y:clamp(Math.round(y),0,4000)})

export function fitNodes(nodes,w,h,circuit=false){
  if(!nodes.length)return {x:0,y:0,z:1}
  const left=Math.min(...nodes.map(n=>n.x)),top=Math.min(...nodes.map(n=>n.y))
  const dx=Math.max(...nodes.map(n=>n.x+tileSize(n,circuit).w))-left,dy=Math.max(...nodes.map(n=>n.y+tileSize(n,circuit).h))-top
  // Leave enough room for the floating zoom controls and the port hit areas.
  const z=clamp(Math.min((w-60)/dx,(h-85)/dy),minZoom,1.3)
  return {x:(w-z*dx)/2-left*z,y:(h-32-z*dy)/2-top*z,z}
}

export function toWorld(view,p){
  return {x:(p.x-view.x)/view.z,y:(p.y-view.y)/view.z}
}

export function zoomAt(view,p,factor){
  const point=toWorld(view,p)
  const z=clamp(view.z*factor,minZoom,maxZoom)
  return {x:p.x-point.x*z,y:p.y-point.y*z,z}
}

// A port with no slot is an output. The same filter drives the menu, the
// compatibility highlight and the connection guard.
export function signalKind(port){
  const def=types[port.node.type]
  return port.slot==null?def.kind:def.inputs[port.slot]
}

export function canLink(a,b){
  return a.node.id!==b.node.id && (a.slot==null)!==(b.slot==null) && signalKind(a)===signalKind(b)
}

export function canSpawn(nodes,type,port){
  const def=types[type]
  if(!def.kind&&nodes.some(n=>n.type===type))return false
  if(!port)return true
  return port.slot==null?def.inputs.includes(signalKind(port)):def.kind===signalKind(port)
}

export function freePosition(nodes,x,y,circuit=false,type){
  const start=nodePosition(x,y)
  const size=tileSize({type},circuit)
  const clear=p=>nodes.every(n=>p.x>=n.x+tileSize(n,circuit).w+24 || n.x>=p.x+size.w+24 ||
    p.y>=n.y+tileSize(n,circuit).h+16 || n.y>=p.y+size.h+16)
  if(clear(start))return start
  const below=nodePosition(start.x,start.y+108)
  if(clear(below))return below
  // Include space above and to the left, even near a document boundary.
  for(let r=1;r<=10;r++){
    for(let dy=-r;dy<=r;dy++){
      for(let dx=-r;dx<=r;dx++){
        if(Math.max(Math.abs(dy),Math.abs(dx))!==r)continue
        const p=nodePosition(start.x+dx*180,start.y+dy*108)
        if(clear(p))return p
      }
    }
  }
  throw Error('Make some room on the canvas before adding a node.')
}

// Dragging from an output extends its chain just like Add node. Dragging
// from an input inserts upstream, retaining its old source whenever possible.
export function spawnNode(nodes,type,at,port,circuit=false){
  if(!canSpawn(nodes,type,port))throw Error('Choose a compatible node.')
  const {x,y}=freePosition(nodes,at.x,at.y,circuit,type)
  if(!port||port.slot==null)return insertNode(nodes,type,port?.node.id,x,y)
  const {node,slot}=port
  const old=node.inputs[slot]
  const added=insertNode(nodes,type,null,x,y)
  const upstream=types[type].inputs.indexOf(signalKind(port))
  let next=added.nodes
  if(old&&upstream>=0)next=attach(next,old,added.selected,upstream)
  next=attach(next,added.selected,node.id,slot)
  return {nodes:next,selected:added.selected}
}
