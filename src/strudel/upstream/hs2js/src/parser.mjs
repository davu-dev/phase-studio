import Parser from 'web-tree-sitter';



let base;

/**
 * Set the path to the haskell parser
 * @param {string} path
 */
export function setBase(path) {
  base = path;
}

let isReady = false,
  parser;
async function _loadParser() {
  const treeSitterWasm = import.meta.env
    ? (await import('web-tree-sitter/tree-sitter.wasm?url')).default
    : import.meta.resolve('web-tree-sitter/tree-sitter.wasm');
  const grammarWasm = import.meta.env
    ? (await import('tree-sitter-haskell/tree-sitter-haskell.wasm?url')).default
    : new URL(import.meta.resolve('tree-sitter-haskell/tree-sitter-haskell.wasm'));
  await Parser.init({
    locateFile(scriptName, scriptDirectory) {
      if (base) {
        return `${base}${scriptName}`;
      }
      return treeSitterWasm;
    },
  });
  parser = new Parser();
  let grammarUrl = base ? `${base}tree-sitter-haskell.wasm` : grammarWasm;
  const Lang = await Parser.Language.load(grammarUrl);
  parser.setLanguage(Lang);
  isReady = true;
  return parser;
}

let parserLoaded;

/**
 * load the Haskell Parser
 * @returns {void}
 */
export function loadParser() {
  if (!parserLoaded) {
    parserLoaded = _loadParser();
  }
  return parserLoaded;
}

/**
 * Parse code in Haskell notation
 * @param {string} code
 * @returns {*}
 */
export function parse(code) {
  if (!isReady) {
    throw new Error('hs2js not ready. await loadParser before calling evaluate or parse functions');
  }
  // for some reason, the parser doesn't like new lines..
  return parser.parse(code.replaceAll('\n\n', '~~~~').replaceAll('\n', ' ').replaceAll('~~~~', ' \n'));
}
