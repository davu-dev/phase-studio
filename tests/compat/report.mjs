import { compareCase } from './compare.mjs'
import { digest } from './sampleFixtures.mjs'

export const fingerprint = c => digest(JSON.stringify(c))

export function proof(c,host,expected,actual) {
  return {...host,id:c.id,caseSha256:fingerprint(c),expected,actual,
    status:compareCase(expected,actual,c.tolerance).pass ? 'pass' : 'fail'}
}

export function gate(entries, cases, evidence = {}) {
  const missing = [], failures = [], unverified = [], unavailable = []
  const index = rows=>{
    const map = new Map()
    for (const row of rows) {
      if (!row?.id || map.has(row.id)) failures.push(row?.id || 'invalid-id')
      else map.set(row.id,row)
    }
    return map
  }
  const required = index(entries)
  const definitions = index(cases)
  const results = index(evidence.results ?? [])
  if (!entries.length || !cases.length) missing.push('empty-suite')
  for (const id of new Set([...definitions.keys(),...results.keys()]))
    if (!required.has(id)) failures.push(id)
  for (const id of required.keys()) {
    const c = definitions.get(id), r = results.get(id)
    const entry = required.get(id)
    if (!c?.fixture || entry.binding!==c.binding || entry.family!==c.family) missing.push(id)
    else if (!r) unverified.push(id)
    else if (r.status==='unavailable') {
      unavailable.push(id)
      unverified.push(id)
    } else if (r.stub || r.skipped || r.mock || r.simulated || !['pass','fail'].includes(r.status)) failures.push(id)
    else if (!evidence.revision || r.revision!==evidence.revision || r.caseSha256!==fingerprint(c) ||
      !r.os || !r.browser || !r.path || !r.device || !r.permission ||
      (c.device && (r.device!==c.device || r.physical!==true || r.permission!=='granted'))) unverified.push(id)
    else if (r.status!=='pass' || !compareCase(r.expected,r.actual,c.tolerance).pass) failures.push(id)
  }
  return {ready:!(missing.length || failures.length || unverified.length),missing,failures,unverified,unavailable}
}

// A separately collected device run must cite its build and the actual receiver
// artifact. Never let its own "expected" data replace the independent observation.
export function deviceResults(records,cases,oracles,pin,project) {
  const results = []
  for (const record of records) {
    if (record.project!==project) continue
    const c = cases.find(c=>c.id===record.id)
    if (!c?.device) throw Error('Unknown device case '+record.id)
    const current = record.reference===pin && oracles.has(c.id)
    results.push({...record,caseSha256:current ? record.caseSha256 : null,expected:oracles.get(c.id)})
  }
  return results
}
