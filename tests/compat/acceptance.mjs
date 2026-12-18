import { gate } from './report.mjs'

// Keep the per-browser matrix separate. An observation with a substitute
// sound cannot prove the voice, even if other measured fields match.
export function compatibilityReport({ version, entries, cases }, evidence) {
  const results = evidence.results ?? []
  const hosts = [...new Set(results.map((r) => r.browser).filter(Boolean))]
  return { version, hosts, ...gate(entries, cases, { ...evidence, results }) }
}
