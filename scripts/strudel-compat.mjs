// Local: npm run test:compat. Release adds live drift detection and requires
// every case on every applicable host. The JSON report lives outside the app.
// To extend: add {id,family,task,fixture,expected} to cases.json's measured list.
// fixture is a JSON filename under tests/compat, expected is its top-level key.
// Map that filename to its executable inputs in fixtureInputs.
// Record the candidate from the task's .spec.mjs with record(test.info(),browser,id,actual).
// Reuse an inventory ID only for its exact obligation, review, then run --review.
// For conditional tests, PHASE_COMPAT_DEVICE_EVIDENCE points to a JSON array of
// sanitized, independently reviewed receiver records (see report.mjs). No such
// file is required for local regression checks. Never bundle or upload these logs.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { platform, release } from 'node:os'
import { loadSuite } from '../tests/compat/reference.mjs'
import { lock } from '../tests/compat/sampleFixtures.mjs'
import { compatibilityReport } from '../tests/compat/acceptance.mjs'
import { deviceResults, gate, proof } from '../tests/compat/report.mjs'

const json = value => JSON.stringify(value,null,2)+'\n'
const strict = process.argv.includes('--release')
const hosts = ['chromium','firefox','webkit']

// Run after reviewing a fixture change. Never update upstream hashes here.
if (process.argv.includes('--review') && !strict) {
  const {entries,cases,hashes} = loadSuite({review:true})
  const report = gate(entries,cases)
  if (report.missing.length || report.failures.length) throw Error('Incomplete or duplicate entries')
  console.log(entries.length,'inventory entries',hashes)
  Object.assign(lock.surface,hashes)
  writeFileSync('tests/compat/reference.lock.json',json(lock))
} else {
  await run()
}

async function run() {
  const {reference,cases,entries,oracles} = loadSuite()
  const {regressions} = reference.manifest
  const installed = cases.filter(c=>oracles.has(c.id) && !c.device)
  const deviceFile = process.env.PHASE_COMPAT_DEVICE_EVIDENCE
  const records = strict && deviceFile ? JSON.parse(readFileSync(deviceFile)) : []
  if (!Array.isArray(records) || records.some(r=>!hosts.includes(r.project))) throw Error('Unknown device environment')
  const revision = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
  const status = execFileSync('git',['status','--porcelain','--','src','tests','scripts','package*.json'])
  const candidate = status.length ? revision+'-dirty' : revision
  const path = 'test-results/strudel-compat.json'
  const problems = []
  if (strict) {
    if (status.length) problems.push('Release evidence requires a clean candidate')
    const check = spawnSync(process.execPath,['scripts/strudel-reference.mjs','--inventory'],{stdio:'inherit'})
    if (check.status!==0) problems.push('Reference drift or unavailable upstream')
  }
  const files = [...new Set(installed.map(c=>c.test))]
  const stems = [...new Set([...Object.keys(regressions), ...files.map(file=>file.slice(6,-9))])]
  const suites = stems.flatMap(s=>s==='strudelInteractions' ? ['strudelGestures','strudelSequences','strudelRepl'] : [s])
  const node = spawnSync(process.execPath,['--test','--test-reporter=tap','tests/doughMemory.test.mjs','tests/portable.test.mjs',
    ...suites.map(s=>'tests/'+s+'.test.mjs')],{encoding:'utf8'})
  if (node.status!==0 || !/^# pass [1-9]/m.test(node.stdout) || /^# (?:skipped|todo) [1-9]/m.test(node.stdout)) {
    console.error(node.stderr,node.stdout)
    problems.push('Failed, empty or skipped Node suite')
  }
  console.log(node.stdout.match(/^# pass .+/m)?.[0],'Node checks')
  // Select all measured specs plus explicit D regressions. Fail on a disappeared
  // title even if the rest of the file still runs.
  const titles = Object.values(regressions).flat()
  const grep = [...files.filter(file=>!file.endsWith('/samplePlayback.spec.mjs')).map(file=>file.split('/').pop()),...titles]
  const args = ['node_modules/@playwright/test/cli.js','test',...stems.map(s=>'tests/'+s+'.spec.mjs'),
    '--workers=2','--reporter=json','--forbid-only','--grep',grep.map(literal).join('|')]
  const result = spawnSync(process.execPath,args,{encoding:'utf8',maxBuffer:64*1024*1024})
  if (result.status!==0) {
    console.error(result.stderr)
    problems.push('Browser checks failed')
  }
  const data = JSON.parse(result.stdout || '{}')
  const runs = []
  function visit(suite) {
    for (const spec of suite.specs ?? []) for (const test of spec.tests) {
      const [observed] = test.results
      const key = [test.projectName,spec.file,spec.title].join(' ')
      if (test.status!=='expected' || test.expectedStatus!=='passed' || test.results.length!==1 ||
          observed?.status!=='passed' || test.annotations.some(a=>['skip','fixme'].includes(a.type))) {
        problems.push(key)
        console.error(observed?.error?.message ?? key)
      } else runs.push({host:test.projectName,file:spec.file,title:spec.title,attachments:observed.attachments})
    }
    for (const child of suite.suites ?? []) visit(child)
  }
  visit(data)
  // Physical evidence is independent of the browser automation projects. Each
  // named session has one eligible environment. Other conditional features
  // require a positive result on a capable host, even if other APIs are absent.
  const conditional = cases.filter(c=>c.device)
  const ids = new Set(conditional.map(c=>c.id))
  const physical = deviceResults(records,cases,oracles,lock.commit)
  const devicesGate = gate(entries.filter(e=>ids.has(e.id)),conditional,{revision:candidate,results:physical})
  if (devicesGate.missing.length || devicesGate.failures.length) problems.push('Device mappings or comparisons failed')
  if (devicesGate.unavailable.length) console.log('Unavailable environments',devicesGate.unavailable)
  const reports = {}
  if (!data.stats?.expected || data.stats.skipped || data.stats.flaky || data.stats.unexpected)
    problems.push('Empty, skipped, flaky or failing Playwright suite')
  for (const host of hosts) {
    const executed = runs.filter(r=>r.host===host)
    for (const [file,names] of Object.entries(regressions)) for (const name of names)
      if (!executed.some(r=>r.file===file+'.spec.mjs' && r.title.startsWith(name))) problems.push(host+' missing '+name)
    const results = []
    for (const run of executed) for (const attachment of run.attachments) {
      if (!attachment.name.startsWith('compat:')) continue
      const id = attachment.name.slice(7)
      const c = installed.find(def=>def.id===id)
      if (!c || c.test!=='tests/'+run.file) {
        problems.push('Unmapped evidence '+id)
        continue
      }
      const {actual,browser,rate,seed,permission} = JSON.parse(Buffer.from(attachment.body,'base64'))
      if (!browser || !Number.isFinite(seed) || (c.kind==='marker' && rate!==44100))
        problems.push('Invalid capture metadata for '+id)
      results.push(proof(c,{revision:candidate,os:platform()+' '+release(),browser:host+' '+browser,
        device:'guest',permission,seed,rate,path},oracles.get(id),actual))
    }
    const evidence = {revision:candidate,results}
    const local = gate(installed,installed,evidence)
    const all = compatibilityReport({version:lock.commit, entries:entries.filter(e=>!ids.has(e.id)),
      cases:cases.filter(c=>!c.device)},evidence)
    if (!local.ready) problems.push(host+' installed cases '+JSON.stringify(local))
    if (all.missing.length || all.failures.length) problems.push(host+' inventory mappings or comparisons failed')
    console.log(host,executed.length,'browser checks,',results.length,'observations,',all.unverified.length,'unverified')
    if (all.unavailable.length) console.log(host,'unavailable',all.unavailable)
    reports[host] = {all,results,tests:executed.map(r=>r.title)}
  }
  console.log('Physical evidence',devicesGate.unverified.length,'of',conditional.length,'unverified')
  const remaining = new Set([...devicesGate.unverified,...Object.values(reports).flatMap(r=>r.all.unverified)])
  console.log(remaining.size,'total unverified obligations')
  for (const family of Object.keys(reference.manifest.families)) {
    const group = cases.filter(c=>c.family===family)
    const open = group.filter(c=>remaining.has(c.id))
    console.log(family,open.length+'/'+group.length,'open',open[0]?.id ?? '')
  }
  const devices = [...new Set(cases.filter(c=>remaining.has(c.id)).map(c=>c.device).filter(Boolean))]
  console.log('Unverified device or endpoint requirements:',devices.join(', '))
  const failures = new Set([...devicesGate.failures,...Object.values(reports).flatMap(r=>r.all.failures)])
  const summary = {
    inventory:entries.length, independentObservations:oracles.size,
    withoutReference:cases.filter(c=>!oracles.has(c.id)).length,
    failedComparisons:failures.size, unverified:remaining.size,
    unverifiedDevices:devicesGate.unverified.length,
    checks:Object.fromEntries(Object.entries(reports).map(([host,r])=>[host,r.tests.length])),
  }
  console.log('Independent observations',summary.independentObservations,'of',summary.inventory,
    '· failed comparisons',summary.failedComparisons)
  const ready = strict && !problems.length && !remaining.size
  const verification = {upstream:lock.surface.sha256,manifest:lock.surface.casesSha256,
    cases:lock.surface.entriesSha256,node:process.version}
  mkdirSync('test-results',{recursive:true})
  writeFileSync(path,json({candidate,reference:lock.commit,verification,summary,ready,problems,devices,devicesGate,physical,reports,cases}))
  console.log('Full case definitions, evidence and remaining IDs in',path)
  console.log('Release',ready ? 'ready' : 'not certified')
  if (problems.length || (strict && !ready)) {
    for (const issue of problems) console.error(issue)
    process.exitCode = 1
  }
}

function literal(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
}
