// Runtime meter IDs cannot collide with user or imported project IDs.
// Persist only the optional strip settings under the master, never these IDs.
export const returns = [
  { id:Symbol('reverb'), field:'reverbReturn', send:'reverbSend', name:'Reverb', color:'#a7c8d7' },
  { id:Symbol('delay'), field:'delayReturn', send:'delaySend', name:'Delay', color:'#c7b3dc' },
]
