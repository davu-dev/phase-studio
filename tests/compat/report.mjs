import { readFileSync, statSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { compareCase } from './compare.mjs'
import { digest } from './sampleFixtures.mjs'

export const fingerprint = c => digest(JSON.stringify(c))

export function proof(c,host,expected,actual) {
  return {...host,id:c.id,caseSha256:fingerprint(c),expected,actual,
    status:compareCase(expected,actual,c.tolerance).pass ? 'pass' : 'fail'}
}

// Receiver JSON contains the exact sanitized record including observed data,
// excluding the envelope path, its SHA-256 and the separately pinned oracle.
function matchesArtifact({path,artifactSha256,expected,...observed}) {
  try {
    if (typeof path!=='string' || !statSync(path).isFile()) return false
    const bytes = readFileSync(path)
    return digest(bytes)===artifactSha256 && isDeepStrictEqual(JSON.parse(bytes),observed)
  } catch { return false }
}

function eligibleHost(c,r) {
  const match = typeof r.browser==='string' && r.browser.match(/^(Chrome|Firefox|Safari) (\d+(?:\.\d+)*)$/)
  return match && c.environments?.find(host=>
    host.project===r.project && host.os===r.os && host.browser===match[1])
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
  const results = Map.groupBy(evidence.results ?? [],r=>r?.id)
  if (!entries.length || !cases.length) missing.push('empty-suite')
  for (const id of new Set([...definitions.keys(),...results.keys()]))
    if (!required.has(id)) failures.push(id || 'invalid-id')
  for (const [id,entry] of required) {
    const c = definitions.get(id)
    if (!c?.fixture || entry.binding!==c.binding || entry.family!==c.family) {
      missing.push(id)
      continue
    }
    const hosts = new Set()
    let passed = false, stale = false, failed = false
    for (const r of results.get(id) ?? []) {
      const host = c.device ? eligibleHost(c,r) : 'local'
      if (hosts.has(host) || r.stub || r.skipped || r.mock || r.simulated || r.fallback) failed = true
      hosts.add(host)
      if (!host || !evidence.revision || r.revision!==evidence.revision || r.caseSha256!==fingerprint(c) ||
        !r.os || !r.browser || !r.path || !r.device || !r.permission ||
        (c.device && (r.device!==c.device || !matchesArtifact(r)))) {
        stale = true
      } else if (r.status==='unavailable' && r.reason) {
        unavailable.push(id)
      } else if (r.status!=='pass' || (c.device && (r.physical!==true || r.permission!=='granted')) ||
        !compareCase(r.expected,r.actual,c.tolerance).pass) failed = true
      else passed = true
    }
    if (failed) failures.push(id)
    else if (!passed || stale) unverified.push(id)
  }
  return {ready:!(missing.length || failures.length || unverified.length),missing,failures,unverified,unavailable}
}

// Never let a receiver's own expected values replace independent observations.
export function deviceResults(records,cases,oracles,pin) {
  return records.map(record=>{
    const c = cases.find(c=>c.id===record.id)
    if (!c?.device) throw Error('Unknown device case '+record.id)
    const current = record.reference===pin && oracles.has(c.id)
    return {...record,caseSha256:current ? record.caseSha256 : null,expected:oracles.get(c.id)}
  })
}
