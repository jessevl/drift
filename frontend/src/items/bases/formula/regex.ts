/**
 * @file regex.ts
 * @description The patterns of regexTest, regexMatch and regexReplace on the device: a pattern is read as RE2 (Go's syntax) and translated to an equivalent JavaScript pattern, or refused as #VALUE when JavaScript would read it differently or RE2 does not have it (lookaround, backreferences, flags anywhere but in one group at the start). `.`, `\s`, `\A`, `\z`, `\Q...\E`, POSIX classes, octal and `\x{...}` escapes, `\pL` and script names are rewritten; a literal brace or bracket is escaped. The text a pattern runs on is capped like on the server, and replacing skips an empty match right after a match, as Go does.
 * Used by: the regex functions (funcsText.ts). Twin of backend/internal/bases/formula/regex.go.
 */
import { err, type V } from './value';

const MAX_PATTERN = 500;
const MAX_TEXT = 100_000;
const MAX_REPEAT = 1000;

const POSIX: Record<string, string> = {
  alnum: '0-9A-Za-z',
  alpha: 'A-Za-z',
  ascii: '\\x00-\\x7F',
  blank: '\\t ',
  cntrl: '\\x00-\\x1F\\x7F',
  digit: '0-9',
  graph: '!-~',
  lower: 'a-z',
  print: ' -~',
  punct: '!-\\/:-@\\[-`{-~',
  space: '\\t\\n\\v\\f\\r ',
  upper: 'A-Z',
  word: '0-9A-Za-z_',
  xdigit: '0-9A-Fa-f',
};

const CATEGORIES = new Set('L Lu Ll Lt Lm Lo M Mn Mc Me N Nd Nl No P Pc Pd Ps Pe Pi Pf Po S Sm Sc Sk So Z Zs Zl Zp C Cc Cf Cs Co Cn'.split(' '));

class Refused extends Error {}

const hex = (c: string): string => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`;

/** `\p{X}` in JavaScript for an RE2 class name: a general category, Any, or a script. */
function property(name: string, negate: boolean): string {
  let n = name;
  let neg = negate;
  if (n.startsWith('^')) {
    n = n.slice(1);
    neg = !neg;
  }
  if (!/^[A-Za-z_]+$/.test(n)) throw new Refused('unknown class');
  const body = CATEGORIES.has(n) || n === 'Any' ? n : `Script=${n}`;
  return `\\${neg ? 'P' : 'p'}{${body}}`;
}

/** Reads one escape at rs[i] (the backslash) and returns its JavaScript form and the next index. */
function escape(rs: string[], i: number, inClass: boolean): [string, number] {
  const c = rs[i + 1];
  if (c === undefined) throw new Refused('a pattern cannot end with \\');
  if (c >= '0' && c <= '7') {
    // Octal, as RE2 reads it: \0, \0NN, or two or three digits; a single nonzero digit is a backreference.
    let j = i + 1;
    let digits = '';
    while (j < rs.length && digits.length < 3 && (rs[j] ?? '') >= '0' && (rs[j] ?? '') <= '7') digits += rs[j++];
    if (c !== '0' && digits.length < 2) throw new Refused('backreferences are not supported');
    return [hex(String.fromCodePoint(parseInt(digits, 8))), j];
  }
  if (c === '8' || c === '9') throw new Refused('backreferences are not supported');
  switch (c) {
    case 'd':
    case 'D':
    case 'w':
    case 'W':
      return [`\\${c}`, i + 2];
    case 'b':
    case 'B':
      if (inClass) throw new Refused('invalid escape');
      return [`\\${c}`, i + 2];
    case 's':
      return [inClass ? '\\t\\n\\f\\r ' : '[\\t\\n\\f\\r ]', i + 2];
    case 'S':
      if (inClass) throw new Refused('\\S inside a class is not supported');
      return ['[^\\t\\n\\f\\r ]', i + 2];
    case 'A':
    case 'z':
      if (inClass) throw new Refused('invalid escape');
      return [c === 'A' ? '(?<![\\s\\S])' : '(?![\\s\\S])', i + 2];
    case 'a':
      return ['\\x07', i + 2];
    case 'f':
    case 't':
    case 'n':
    case 'r':
    case 'v':
      return [`\\${c}`, i + 2];
    case 'x': {
      if (rs[i + 2] === '{') {
        let j = i + 3;
        let h = '';
        while (j < rs.length && rs[j] !== '}') h += rs[j++];
        if (!/^[0-9A-Fa-f]{1,6}$/.test(h) || parseInt(h, 16) > 0x10ffff) throw new Refused('invalid escape');
        return [`\\u{${h}}`, j + 1];
      }
      const h = (rs[i + 2] ?? '') + (rs[i + 3] ?? '');
      if (!/^[0-9A-Fa-f]{2}$/.test(h)) throw new Refused('invalid escape');
      return [`\\u{${h}}`, i + 4];
    }
    case 'p':
    case 'P': {
      if (rs[i + 2] === '{') {
        let j = i + 3;
        let name = '';
        while (j < rs.length && rs[j] !== '}') name += rs[j++];
        if (j >= rs.length) throw new Refused('invalid class');
        return [property(name, c === 'P'), j + 1];
      }
      const name = rs[i + 2] ?? '';
      if (!/^[A-Za-z]$/.test(name)) throw new Refused('invalid class');
      return [property(name, c === 'P'), i + 3];
    }
  }
  if (/^[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]$/.test(c)) return [hex(c), i + 2];
  throw new Refused('invalid escape');
}

/** Reads a character class starting at rs[i] (the `[`). */
function charClass(rs: string[], i: number): [string, number] {
  let out = '[';
  let j = i + 1;
  if (rs[j] === '^') {
    out += '^';
    j++;
  }
  if (rs[j] === ']') {
    out += '\\]';
    j++;
  }
  while (j < rs.length && rs[j] !== ']') {
    const c = rs[j] ?? '';
    if (c === '[' && rs[j + 1] === ':') {
      const close = rs.slice(j).join('').indexOf(':]');
      if (close > 1) {
        const name = rs.slice(j + 2, j + close).join('');
        if (name.startsWith('^')) throw new Refused('negated character class names are not supported');
        const set = POSIX[name];
        if (set === undefined) throw new Refused('unknown character class');
        out += set;
        j += close + 2;
        continue;
      }
    }
    if (c === '\\') {
      const [text, next] = escape(rs, j, true);
      out += text;
      j = next;
      continue;
    }
    out += c === '[' ? '\\[' : c;
    j++;
  }
  if (j >= rs.length) throw new Refused('missing ]');
  return [`${out}]`, j + 1];
}

/** Translates an RE2 pattern to JavaScript (source and flags), or throws Refused. */
function translate(pat: string): { source: string; flags: string } {
  const rs = Array.from(pat);
  let i = 0;
  let flags = 'u';
  let dotAll = false;
  const lead = /^\(\?([ims]+)\)/.exec(pat);
  if (lead) {
    const f = lead[1] ?? '';
    if (f.includes('i')) flags += 'i';
    if (f.includes('m')) flags += 'm';
    dotAll = f.includes('s');
    i = lead[0].length;
  }
  let out = '';
  while (i < rs.length) {
    const c = rs[i] ?? '';
    const rest = (n: number) => rs.slice(i, i + n).join('');
    if (c === '\\') {
      if (rs[i + 1] === 'Q') {
        let j = i + 2;
        while (j < rs.length && !(rs[j] === '\\' && rs[j + 1] === 'E')) {
          const ch = rs[j] ?? '';
          out += /\w/.test(ch) ? ch : hex(ch);
          j++;
        }
        if (j < rs.length) j += 2;
        i = j;
        continue;
      }
      const [text, next] = escape(rs, i, false);
      out += text;
      i = next;
    } else if (c === '[') {
      const [text, next] = charClass(rs, i);
      out += text;
      i = next;
    } else if (c === '(') {
      if (rs[i + 1] !== '?') {
        out += '(';
        i++;
      } else if (rest(3) === '(?:') {
        out += '(?:';
        i += 3;
      } else if (rest(4) === '(?P<') {
        out += '(?<';
        i += 4;
      } else if (rest(3) === '(?<' && rs[i + 3] !== '=' && rs[i + 3] !== '!') {
        out += '(?<';
        i += 3;
      } else if (rest(3) === '(?=' || rest(3) === '(?!' || rest(4) === '(?<=' || rest(4) === '(?<!') {
        throw new Refused('lookaround is not supported');
      } else {
        throw new Refused('pattern flags must come first, as in (?i)abc');
      }
    } else if (c === '.') {
      out += dotAll ? '[\\s\\S]' : '[^\\n]';
      i++;
    } else if (c === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(rs.slice(i, i + 16).join(''));
      if (m) {
        if (Number(m[1]) > MAX_REPEAT || (m[2] !== undefined && m[2] !== '' && Number(m[2]) > MAX_REPEAT)) throw new Refused('the repeat count is too large');
        out += m[0];
        i += m[0].length;
      } else {
        out += '\\{';
        i++;
      }
    } else if (c === '}' || c === ']') {
      out += `\\${c}`;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return { source: out, flags };
}

const cache = new Map<string, RegExp | V>();

/** The pattern as a JavaScript RegExp, or an error value when either engine would refuse it. Cached. */
export function compilePattern(pat: string): RegExp | V {
  const hit = cache.get(pat);
  if (hit) return hit;
  let out: RegExp | V;
  if (Array.from(pat).length > MAX_PATTERN) {
    out = err('#VALUE: the pattern is too long');
  } else {
    try {
      const { source, flags } = translate(pat);
      out = new RegExp(source, flags);
    } catch (e) {
      out = err(`#VALUE: ${e instanceof Refused ? e.message : 'the pattern is not valid'}`);
    }
  }
  if (cache.size > 500) cache.clear();
  cache.set(pat, out);
  return out;
}

/** An error when the text is too long for a pattern (counted in characters, as on the server). */
export function regexText(s: string): V | undefined {
  if (s.length > MAX_TEXT && Array.from(s).length > MAX_TEXT) return err('#VALUE: the text is too long for a pattern');
  return undefined;
}

/** Every match replaced by a literal text; an empty match right after a match is skipped, as Go does. */
export function replaceAllLiteral(re: RegExp, s: string, repl: string): string {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let out = '';
  let last = 0;
  let prevEnd = -1;
  for (;;) {
    if (g.lastIndex > s.length) break;
    const m = g.exec(s);
    if (!m) break;
    const start = m.index;
    const end = start + m[0].length;
    if (end === start) {
      const step = (s.codePointAt(start) ?? 0) > 0xffff ? 2 : 1;
      g.lastIndex = start + step;
      if (start === prevEnd) continue;
    }
    out += s.slice(last, start) + repl;
    last = end;
    prevEnd = end;
  }
  return out + s.slice(last);
}
