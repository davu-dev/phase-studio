// Ordering and types are significant. Allow numeric error only by prior agreement.
export function compareCase(expected, actual, tolerance = {}) {
  const {absolute = 0, audible = false} = tolerance
  const fail = path => ({pass:false,path})
  if (![absolute,...Object.values(tolerance.fields ?? {})].every(x=>Number.isFinite(x) && x>=0))
    return fail('tolerance')
  if (expected==null || actual==null) return fail('empty')
  if (audible && ![expected,actual].every(v=>Array.isArray(v?.pcm) && v.pcm.some(x=>Math.abs(x)>1e-6)))
    return fail('pcm')
  function difference(a,b,path) {
    if (typeof a==='number')
      return Number.isFinite(a) && Number.isFinite(b) &&
        Math.abs(a-b)<=(tolerance.fields?.[path.split('.')[1]] ?? absolute) ? null : path
    if (a===null || typeof a!=='object')
      return (a===null || typeof a==='boolean' || typeof a==='string') && a===b ? null : path
    if (!b || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b)) return path
    if (Array.isArray(a) && (a.length!==b.length || a.length!==Object.keys(a).length)) return path
    const keys = Object.keys(a)
    if (keys.length!==Object.keys(b).length || (path==='$' && !keys.length)) return path
    for (const key of keys) {
      if (!Object.hasOwn(b,key)) return path+'.'+key
      const diff = difference(a[key],b[key],path+'.'+key)
      if (diff) return diff
    }
    return null
  }
  const path = difference(expected,actual,'$')
  return path ? fail(path) : {pass:true}
}
