import { readFileSync } from 'node:fs'
import { digest, lock, reference as samples } from './sampleFixtures.mjs'

const read = file => readFileSync(new URL(file,import.meta.url))
const tests = {
  13:'sampleSources',14:'samplePlayback',15:'sampleRoundTrip',16:'compatInventory',17:'strudelLanguage',
  18:'strudelClock',19:'strudelAudio',20:'strudelEffects',21:'strudelExtensions',22:'strudelCsound',
  23:'strudelMidi',24:'strudelBridges',25:'strudelInputs',26:'strudelVisuals',27:'strudelHydra',
  28:'strudelWorkspace',29:'strudelAcceptance',
}
const packages = {
  soundfonts:'extensions', dough:'extensions', kabelsalat:'extensions', csound:'E6', midi:'E7',
  osc:'E8', mqtt:'E8', websocket:'E8', serial:'E8', gamepad:'E9', motion:'E9', draw:'E10',
  hydra:'E11', settings:'E12', codemirror:'E12', webaudio:'E4', superdough:'E4', sampler:'D2',
  edo:'E2', xen:'E2', mondo:'E2', mondough:'E2', tidal:'E2', hs2js:'E2',
}

// A binding can occur in several namespaces. Keep separate obligations for each spelling,
// including collisions, and never infer a pass from its canonical name.
export function inventory({surface:s,manifest}) {
  const entries = []
  const site = lock.site+'/'
  const source = lock.surface.archive
  const add = (kind,binding,family,reference=site,fixture=binding) => {
    entries.push({id:kind+':'+binding,binding,kind,family,reference,fixture})
  }
  const owners = new Map()
  for (const [pkg,names] of Object.entries(s.exports))
    for (const name of names) owners.set(name,pkg)
  const controls = new Set(s.controls)
  function classify(key,pkg) {
    const name = key.replace(/^Pattern#/,'')
    const canonical = Object.hasOwn(s.aliases,name) ? s.aliases[name] : name
    if (/^(setcps|setcpm|cps|cpm|all|each|hush|[dpq]\d?|onTrigger|onSchedule|clock|scheduler)$/i.test(canonical)) return 'E3'
    if (/^(midi(?:bend|chan|cmd|map|port|touch|Input(?:#createCC)?)?|ccn|ccv|nrpnn|nrpv|sysex(?:data|id)?|polyTouch|progNum|ctlNum)$/i.test(canonical)) return 'E7'
    if (/^(osc(host|port)?|sdbus|superdirt|mqtt|serial|websocket)$/i.test(canonical)) return 'E8'
    if (/mouse|slider|keyDown|gamepad|widget/i.test(canonical)) return 'E9'
    if (/pianoroll|punchcard|markcss|pitchwheel|spiral|spectrum|color|^_?scope$/i.test(canonical)) return 'E10'
    if (/^(chop|slice|splice|fit|loopAt|scrub|striate)$/.test(canonical)) return 'D5'
    if (/^(speed|end|begin|loop|loopBegin|loopEnd|unit|cut|stackCut|clip)$/.test(canonical)) return 'D4'
    if (/^(bank|s|n)$/.test(canonical)) return 'D3'
    if (/^(samples|loadSamples|aliasBank)$/.test(canonical)) return 'D2'
    if (/^(speak|shabda)$/.test(canonical)) return 'D6'
    if (/^(wt|warp|wavetable|fm|zzfx|noise|byteBeat)/.test(canonical)) return 'E4'
    if (controls.has(name) && !/^(note|freq|chord|degree|mode|anchor|octave|voice|dict|dur|label|activeLabel|val)$/.test(canonical)) return 'E5'
    return packages[pkg ?? owners.get(name)] ?? 'E1'
  }
  for (const key of Object.keys(s.packages)) add('package',key,packages[key] ?? 'E2',source)
  for (const [pkg,names] of Object.entries(s.exports)) {
    add('loader',pkg,packages[pkg] ?? 'E2',lock.surface.loader)
    for (const name of names) add('export',pkg+':'+name,classify(name,pkg),lock.surface.loader)
  }
  for (const [kind,names] of Object.entries({global:s.globals,method:s.methods,alias:Object.keys(s.aliases),control:s.controls}))
    for (const name of names) add(kind,name,classify(name),lock.surface.loader)
  for (const [name,examples] of Object.entries(s.documented)) {
    add('manual',name,classify(name))
    examples.forEach((hash,i)=>add('example',name+':'+i,classify(name),site,hash))
  }
  for (const [page,offsets] of Object.entries(s.lessons))
    offsets.forEach(offset=>add('lesson',page+':'+offset,'E1',source))
  for (const [kind,names] of Object.entries({mini:s.mini,tune:s.tunes,drum:s.drums,exampleSet:s.examples,action:s.actions,
    menu:s.menu,setting:s.settings,shortcut:s.shortcuts}))
    for (const name of names) add(kind,name,['mini','tune','drum','exampleSet'].includes(kind)?'E1':name.startsWith('ExportTab:')?'E13':'E12',source)
  for (const name of s.sounds) add('sound',name,name.startsWith('gm_')?'extensions':'E4',lock.surface.loader)
  for (const [name] of samples.registry) add('asset',name,'D2','sample-observations.json')
  for (const c of samples.cases) add('marker',c.name+'@'+c.cps,['variant','bank'].includes(c.name)?'D3':classify(c.name)==='D5'?'D5':'D4','sample-observations.json')
  for (const [family,row] of Object.entries(manifest.families))
    for (const action of row.actions) add('workflow',family+':'+action,family)
  entries.push({kind:'probe',binding:manifest.probe.id,family:'E1',reference:lock.surface.loader,...manifest.probe})
  const index = new Map(entries.map(e=>[e.id,e]))
  for (const c of manifest.measured) {
    const entry = index.get(c.id)
    if (!entry) entries.push({kind:'measured',binding:c.id,reference:lock.surface.loader,...c})
    else {
      if (entry.family!==c.family || ['probe','marker','measured'].includes(entry.kind))
        throw Error('Ambiguous measurement '+c.id)
      Object.assign(entry,c,{kind:'measured',binding:entry.binding})
    }
  }
  return entries
}

// The two reference captures have deliberately different lifetimes. Reviewing a new
// case may change the case list but cannot update the deployment or sampler pins.
export function loadSuite({review=false,readFixture=read}={}) {
  const data = read('surface.json')
  if (digest(data)!==lock.surface.sha256 || digest(read('sample-observations.json'))!==lock.observationsSha256)
    throw Error('Independent reference drift')
  const raw = read('cases.json')
  const reference = {surface:JSON.parse(data),manifest:JSON.parse(raw)}
  const {manifest} = reference
  const entries = inventory(reference)
  const oracles = new Map()
  const onset = ([value])=>{
    const [n,d=1] = value.split('/')
    return n/d
  }
  const events = reference.surface.probe.events.toSorted((a,b)=>onset(a)-onset(b))
  oracles.set(manifest.probe.id,{events})
  for (const {name,cps,levels,zeroCrossings} of samples.cases)
    oracles.set('marker:'+name+'@'+cps,{levels,crossings:zeroCrossings})
  const { drumCorpus } = manifest
  const drumInput = read('../../src/strudel/drumPatterns.mjs')
  if (digest(drumInput) !== drumCorpus.source) throw Error('Bundled drum patterns differ from the reviewed reference')
  const drumBytes = readFixture(drumCorpus.fixture)
  const drums = JSON.parse(drumBytes)
  const drumHash = digest(JSON.stringify([drumCorpus,digest(drumBytes),digest(readFixture('performance.mjs')),
    digest(read('../../scripts/strudel-performance.mjs'))]))
  if (Object.keys(drums).length !== reference.surface.drums.length) throw Error('Incomplete drum corpus')
  const files = new Map()
  const cases = entries.map(entry=>{
    const {actions,...row} = manifest.families[entry.family]
    const {id,binding,fixture,kind} = entry
    const task = kind==='marker' ? 14 : entry.task ?? row.task
    let hash = entry.reference==='sample-observations.json' ? lock.observationsSha256 :
      lock.digests[entry.reference] ?? lock.surface.digests[entry.reference]
    if (kind==='drum') {
      if (!Object.hasOwn(drums,binding) || !(drums[binding].hits>0) || !/^[a-f0-9]{64}$/.test(drums[binding].sha256))
        throw Error('Invalid independent observation for '+id)
      oracles.set(id,drums[binding])
      hash = drumHash
    }
    if (kind==='measured') {
      if (!/^[\w-]+\.json$/.test(fixture)) throw Error('Invalid fixture file '+id)
      if (!files.has(fixture)) {
        const data = readFixture(fixture)
        const input = manifest.fixtureInputs[fixture]
        if (!/^[\w-]+\.(json|mjs)$/.test(input)) throw Error('Missing fixture input for '+id)
        // Bind each reviewed observation to the source and probe parameters
        // that produce it, even when an edit leaves the trace unchanged.
        const hash = digest(JSON.stringify([digest(data),digest(readFixture(input))]))
        files.set(fixture,{hash,observations:JSON.parse(data)})
      }
      const file = files.get(fixture)
      hash = file.hash
      if (!Object.hasOwn(file.observations,entry.expected)) throw Error('Missing independent observation for '+id)
      oracles.set(id,file.observations[entry.expected])
    }
    const device = Object.hasOwn(manifest.devices,binding) ? manifest.devices[binding] : row.device
    const namedHost = entry.family==='session' && manifest.environments[binding.slice('session:'.length)]
    const environments = device ? namedHost ? [namedHost] : Object.values(manifest.environments) : undefined
    if (!hash || !tests[task] || !fixture || !row.expected) throw Error('Incomplete definition '+id)
    const tolerance = kind==='marker' ? {fields:{levels:5,crossings:1}} : entry.tolerance ?? row.tolerance
    return {...row,...entry,task,digest:hash,fixture:[fixture,row.fixture],device,environments,tolerance,
      test:'tests/'+tests[task]+'.spec.mjs',id}
  })
  const hashes = {casesSha256:digest(raw),entriesSha256:digest(JSON.stringify(cases))}
  if (!review) for (const [key,value] of Object.entries(hashes))
    if (lock.surface[key]!==value) throw Error(key+' changed without inventory review')
  return {reference,entries,cases,oracles,hashes}
}
