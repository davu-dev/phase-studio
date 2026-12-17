import { reify } from '../core/index.mjs';
import { m } from '../mini/index.mjs';
import { loadParser, evaluate } from '../hs2js/src/index.mjs';

function getInfixOperators() {
  let operators = {
    '>': 'set',
    '#': 'set',
    '+': 'add',
    '-': 'sub',
    '*': 'mul',
    '/': 'div',
  };
  let alignments = {
    in: (s) => '|' + s,
    out: (s) => s + '|',
    mix: (s) => '|' + s + '|',
  };
  let ops = {};
  Object.entries(operators).forEach(([o, name]) => {
    // operator without alignment
    ops[o] = (l, r) => reify(l)[name](reify(r));
    Object.entries(alignments).forEach(([a, getSymbol]) => {
      // get symbol with alignment
      let symbol = getSymbol(o);
      ops[symbol] = (l, r) => reify(l)[name][a](reify(r));
    });
  });
  ops['~>'] = (l, r) => reify(l).late(reify(r));
  ops['<~'] = (l, r) => reify(l).early(reify(r));
  ops['<$>'] = (l, r) => reify(r).fmap(l).outerJoin(); // is this right?
  return ops;
}
const ops = getInfixOperators();

/**
 * Allows you to write strudel patterns in tidal syntax
 * @returns {*}
 * @example
 * //await initTidal()
 *
 * //tidal`
 * //d1 $ s "bd*4"
 * //
 * //d2 $ s "[- hh]*4"
 * //`
 */
export async function initTidal() {
  // TODO: implement this in regular land
  globalThis.d1 = (pat) => pat.p('d1');
  globalThis.d2 = (pat) => pat.p('d2');
  globalThis.d3 = (pat) => pat.p('d3');
  globalThis.d4 = (pat) => pat.p('d4');
  globalThis.d5 = (pat) => pat.p('d5');
  globalThis.d6 = (pat) => pat.p('d6');
  globalThis.d7 = (pat) => pat.p('d7');
  globalThis.d8 = (pat) => pat.p('d8');
  globalThis.d9 = (pat) => pat.p('d9');
  return loadParser();
}

// offset is expected to be passed in from transpiler
/**
 * 1. acorn parses JS to find location of tidal call
 * 2. haskell-tree-sitter calls "string" function with node (including location)
 * 3. m function sets locations for individual mini notation atom
 *
 * so the location for a mini notation atom is:
 *
 * js offset + hs offset + atom offset
 * @param {string | string[]} code
 * @param {number} offset
 * @returns {*}
 */
export function tidal(code, offset = 0) {
  if (Array.isArray(code)) {
    code = code.join('');
  }
  return evaluate(code, globalThis, {
    ...ops,
    string: (node) => {
      // parses strings as mini notation and passes location
      const str = node.text.slice(1, -1);
      const col = node.startIndex + offset;
      return m(str, col);
    },
  });
}
