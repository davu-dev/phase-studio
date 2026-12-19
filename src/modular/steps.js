// Only present the pad for complete, literal steps we can round-trip. The
// source field stays available for all other mini-notation (e.g. subdivisions).
const drums=['bd','sd','hh','cp','oh','lt','mt','ht']
const scale=['c','d','eb','f','g','ab','bb']

export function readSteps(node,previousRows){
  if(!node||!['note','s'].includes(node.type))return null
  const line=node.params.value.trim().split(/\s+/)
  if(![4,8,16].includes(line.length))return null
  const steps=line.map(s=>s==='~'?[]:/^\[[^\[\]]+\]$/.test(s)?s.slice(1,-1).split(','):[s])
  const names=steps.flat()
  if(steps.some(s=>new Set(s).size!==s.length))return null
  if(node.type==='s')return names.every(n=>drums.includes(n))?{steps,rows:drums}:null
  if(previousRows&&names.every(n=>previousRows.includes(n)))return {steps,rows:previousRows}
  const base=names.length?Math.min(...names.map(s=>Number(s.at(-1)))):3
  if(!Number.isInteger(base)||base<0||base>8)return null
  const rows=[...scale.map(s=>s+base),'c'+(base+1)]
  return names.every(n=>rows.includes(n))?{steps,rows:rows.reverse()}:null
}

export const writeSteps=steps=>steps.map(s=>s.length>1?'['+s.join(',')+']':s[0]??'~').join(' ')
export const toggleStep=(steps,i,key)=>steps.map((s,j)=>i!==j?s:s.includes(key)?s.filter(n=>n!==key):[...s,key])
