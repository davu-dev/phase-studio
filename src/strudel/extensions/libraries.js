import { parse } from 'pinned-acorn'
import { walk } from 'estree-walker'

// Single-file ES modules live in ordinary code patterns. They are compiled
// by the same disposable worker as the set, with no blob URL or URL resolver.
// Keep original strings (including double quotes) outside mini notation.
export function libraryCode(code) {
  const match = /^\s*\/\/\s*@phase-library[ \t]+([\w.-]{1,128})[ \t]*$/m.exec(code)
  if (!match || code.slice(0, match.index).trim()) return
  const { body } = parse(code, { sourceType:'module', ecmaVersion:2022, locations:true })
  walk({type:'Program',body}, {
    enter(node) {
      if (['ImportDeclaration','ImportExpression','ExportAllDeclaration','MetaProperty'].includes(node.type) ||
          node.type === 'ExportNamedDeclaration' && node.source)
        throw Error('Bundle a self-contained library without imports or re-exports.')
    },
  })
  const exports = []
  const source = body.map(node => {
    const { declaration } = node
    if (node.type === 'ExportDefaultDeclaration') {
      if (declaration.id) exports.push('default:' + declaration.id.name)
      else return 'const __phaseDefault = ' + code.slice(declaration.start,declaration.end) + ';'
      return code.slice(declaration.start,declaration.end)
    }
    if (node.type !== 'ExportNamedDeclaration') return code.slice(node.start,node.end)
    if (!declaration) {
      for (const {local,exported} of node.specifiers) {
        if (!exported.name) throw Error('Use named exports in local libraries.')
        exports.push(exported.name + ':' + local.name)
      }
      return ''
    }
    for (const {id} of declaration.declarations ?? [declaration]) {
      if (id?.type !== 'Identifier') throw Error('Export named variables, classes or functions from local libraries.')
      exports.push(id.name)
    }
    return code.slice(declaration.start,declaration.end)
  })
  if (body.some(n => n.type === 'ExportDefaultDeclaration' && !n.declaration.id))
    exports.push('default:__phaseDefault')
  if (!exports.length) throw Error('Add named exports to the local library ' + match[1] + '.')
  return 'registerLibrary(' + JSON.stringify(match[1]) + ', (()=>{\n' +
    source.join('\n;\n') + '\n;return {' + exports.join(',') + '}\n})());'
}

export function localLibraries() {
  const libraries = new Map()
  return {
    registerLibrary(name, members) {
      if (typeof name !== 'string' || !/^[\w.-]{1,128}$/.test(name) ||
          !members || typeof members !== 'object' || libraries.size >= 64)
        throw Error('Use up to 64 named local libraries.')
      if (libraries.has(name)) throw Error('Duplicate local library ' + name + '.')
      libraries.set(name, Object.freeze({...members}))
    },
    load(name) {
      const library = libraries.get(name)
      if (!library) throw Error('Missing local library “' + name + '”. Add its reviewed source above this pattern.')
      return library
    },
  }
}
