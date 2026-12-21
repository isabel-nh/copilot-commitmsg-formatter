// A small PowerShell lexer: enough of the grammar to find simple commands, their words,
// here-strings and pipeline sources. It returns the same shapes as the bash lexer in shell.ts.

import type { Command, Part, Script, Word } from './shell.ts'

// PowerShell accepts typographic quotes as quote characters.
const SQ = new Set(["'", '\u2018', '\u2019', '\u201A', '\u201B'])
const DQ = new Set(['"', '\u201C', '\u201D', '\u201E'])
const BLANK = /[ \t\f\v\r\u00A0]/
const WORD_END = /[\s;|&(){}<>]/
const VAR = /^(?:[A-Za-z]\w*:)?\w+|^[$^?]/
const ASSIGN = /^[+\-*/%?]?=(?!=)/
const REDIRECT = /^(?:[1-6*])?>>?(?:&[1-6])?/
const ESCAPES: Record<string, string> = { '0': '\0', a: '\x07', b: '\b', e: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }

const crlf = (s: string) => s.replace(/\r\n/g, '\n')

class PwshLexer {
  readonly src: string
  constructor(src: string) {
    this.src = src
  }

  // Parses statements from `i`; nested (inside `$(` or `@(`) stops after the closing paren.
  script(i: number, nested: boolean): Script {
    const src = this.src
    const commands: Command[] = []
    let current: Command | undefined
    let piped: Word[] | undefined
    let depth = 0
    const close = (end: number): Command | undefined => {
      const done = current
      if (done !== undefined) {
        done.end = end
        commands.push(done)
      }
      current = undefined
      return done
    }
    while (i < src.length) {
      const c = src[i]!
      if (BLANK.test(c)) {
        i++
        continue
      }
      if (c === '`' && /^\r?\n/.test(src.slice(i + 1, i + 3))) {
        i += src[i + 1] === '\r' ? 3 : 2
        continue
      }
      if (c === '<' && src[i + 1] === '#') {
        const end = src.indexOf('#>', i + 2)
        i = end < 0 ? src.length : end + 2
        continue
      }
      if (c === '#') {
        while (i < src.length && src[i] !== '\n') i++
        continue
      }
      if (c === '\n') {
        if (current !== undefined || piped === undefined) {
          close(i)
          piped = undefined
        }
        i++
        continue
      }
      const redirect = REDIRECT.exec(src.slice(i, i + 5))
      if (redirect !== null && (c === '>' || src[i + 1] === '>')) {
        current ??= this.newCommand(i, piped)
        piped = undefined
        i += redirect[0].length
        if (!redirect[0].includes('&')) {
          while (i < src.length && BLANK.test(src[i]!)) i++
          i = this.word(i, false).end
        }
        continue
      }
      if (c === '|' || c === '&' || c === ';' || c === '{' || c === '}') {
        const two = src.slice(i, i + 2)
        if (c === '&' && two !== '&&' && current === undefined) {
          i++
          continue
        }
        const done = close(i)
        piped = c === '|' && two !== '||' ? (done ?? commands[commands.length - 1])?.words ?? [] : undefined
        i += two === '&&' || two === '||' ? 2 : 1
        continue
      }
      if (c === '(' || c === ')') {
        close(i)
        piped = undefined
        if (c === ')') {
          if (nested && depth === 0) return { commands, end: i + 1 }
          depth--
        } else depth++
        i++
        continue
      }
      current ??= this.newCommand(i, piped)
      piped = undefined
      const first = current.words.length === 0
      const w = this.word(i, first)
      current.words.push(w)
      i = w.end
      if (first && isVariable(w)) {
        let at = i
        while (at < src.length && BLANK.test(src[at]!)) at++
        const op = ASSIGN.exec(src.slice(at, at + 3))
        if (op !== null) {
          current.words.push({ start: at, end: at + op[0].length, parts: [{ kind: 'literal', quote: 'none', text: op[0], start: at, end: at + op[0].length }] })
          i = at + op[0].length
        }
      }
    }
    close(i)
    return { commands, end: i }
  }

  newCommand(start: number, pipedFrom: Word[] | undefined): Command {
    return { start, end: start, words: [], heredocs: [], hasHerestring: false, hasStdinRedirect: false, inPipeline: pipedFrom !== undefined, pipedFrom }
  }

  word(i: number, first: boolean): Word {
    const src = this.src
    const parts: Part[] = []
    const start = i
    let lit = ''
    let litStart = i
    const flush = (end: number) => {
      if (lit !== '' || end > litStart) parts.push({ kind: 'literal', quote: 'none', text: lit, start: litStart, end })
      lit = ''
    }
    while (i < src.length) {
      const c = src[i]!
      if (WORD_END.test(c)) break
      if (first && lit === '' && parts.length === 1 && isVariable({ start, end: i, parts }) && ASSIGN.test(src.slice(i, i + 3))) break
      if (c === '`') {
        if (/^\r?\n/.test(src.slice(i + 1, i + 3))) break
        const [text, used] = escape(src, i)
        lit += text
        i += used
        continue
      }
      if (c === '@' && (SQ.has(src[i + 1] ?? '') || DQ.has(src[i + 1] ?? ''))) {
        const body = this.hereString(i)
        if (body !== undefined) {
          flush(i)
          i = this.pushHereString(i, body, parts)
          litStart = i
          continue
        }
      }
      if (SQ.has(c)) {
        flush(i)
        i = this.single(i, parts)
        litStart = i
        continue
      }
      if (DQ.has(c)) {
        flush(i)
        i = this.double(i + 1, parts, undefined)
        litStart = i
        continue
      }
      const exp = this.expansion(i, 'none', i === start)
      if (exp !== undefined) {
        flush(i)
        parts.push(exp)
        i = exp.end
        litStart = i
        continue
      }
      lit += c
      i++
    }
    flush(i)
    return { start, end: i, parts }
  }

  single(i: number, parts: Part[]): number {
    const src = this.src
    let text = ''
    let j = i + 1
    for (; j < src.length; j++) {
      const ch = src[j]!
      if (SQ.has(ch)) {
        if (!SQ.has(src[j + 1] ?? '')) break
        text += src[++j]
        continue
      }
      text += ch
    }
    const end = Math.min(j + 1, src.length)
    parts.push({ kind: 'literal', quote: 'single', text: crlf(text), start: i, end })
    return end
  }

  // Parses an expandable body from `i`. With `stop`, the body is a here-string that ends at `stop`.
  double(i: number, parts: Part[], stop: number | undefined): number {
    const src = this.src
    const limit = stop ?? src.length
    let lit = ''
    let litStart = i
    const flush = (end: number) => {
      if (lit !== '' || end > litStart) parts.push({ kind: 'literal', quote: 'double', text: crlf(lit), start: litStart, end })
      lit = ''
    }
    while (i < limit) {
      const c = src[i]!
      if (stop === undefined && DQ.has(c)) {
        if (DQ.has(src[i + 1] ?? '')) {
          lit += src[i + 1]
          i += 2
          continue
        }
        flush(i)
        return i + 1
      }
      if (c === '`') {
        const [text, used] = escape(src, i)
        lit += text
        i += used
        continue
      }
      const exp = c === '$' ? this.expansion(i, 'double', false) : undefined
      if (exp !== undefined) {
        flush(i)
        parts.push(exp)
        i = exp.end
        litStart = i
        continue
      }
      lit += c
      i++
    }
    flush(i)
    return i
  }

  // The body range of a here-string that opens at `i`, and the index past its closing `'@` or `"@`.
  hereString(i: number): { from: number; to: number; end: number } | undefined {
    const src = this.src
    const quotes = SQ.has(src[i + 1]!) ? SQ : DQ
    let at = i + 2
    while (at < src.length && BLANK.test(src[at]!)) at++
    if (src[at] !== '\n') return undefined
    const from = at + 1
    for (let line = from; line < src.length; ) {
      if (quotes.has(src[line]!) && src[line + 1] === '@') {
        const to = line === from ? from : line - (src[line - 2] === '\r' ? 2 : 1)
        return { from, to: Math.max(from, to), end: line + 2 }
      }
      const nl = src.indexOf('\n', line)
      if (nl < 0) break
      line = nl + 1
    }
    return { from, to: src.length, end: src.length }
  }

  pushHereString(i: number, body: { from: number; to: number; end: number }, parts: Part[]): number {
    if (SQ.has(this.src[i + 1]!)) {
      parts.push({ kind: 'literal', quote: 'single', text: crlf(this.src.slice(body.from, body.to)), start: i, end: body.end })
      return body.end
    }
    const before = parts.length
    this.double(body.from, parts, body.to)
    if (parts.length === before) parts.push({ kind: 'literal', quote: 'double', text: '', start: i, end: body.end })
    return body.end
  }

  expansion(i: number, quote: 'none' | 'double', wordStart: boolean): Part | undefined {
    const src = this.src
    const c = src[i]
    const n = src[i + 1] ?? ''
    if (c === '@' && !wordStart) return undefined
    if (c !== '$' && c !== '@') return undefined
    if (n === '(') {
      const script = this.script(i + 2, true)
      return { kind: 'expansion', quote, start: i, end: script.end, script }
    }
    if (n === '{') {
      const end = this.balanced(i + 1)
      return c === '$' ? { kind: 'expansion', quote, start: i, end, name: src.slice(i + 2, end - 1) } : { kind: 'expansion', quote, start: i, end }
    }
    const name = VAR.exec(src.slice(i + 1, i + 128))
    if (name === null) return undefined
    return { kind: 'expansion', quote, start: i, end: i + 1 + name[0].length, name: c === '$' ? name[0] : undefined }
  }

  balanced(i: number): number {
    let depth = 0
    for (; i < this.src.length; i++) {
      if (this.src[i] === '{') depth++
      else if (this.src[i] === '}' && --depth === 0) return i + 1
    }
    return this.src.length
  }
}

function isVariable(w: Word): boolean {
  const [p, ...rest] = w.parts
  return rest.length === 0 && p?.kind === 'expansion' && p.name !== undefined
}

// The text of the backtick escape at `i`, and the number of characters it spans.
function escape(src: string, i: number): [string, number] {
  const n = src[i + 1]
  if (n === undefined) return ['', 1]
  const u = /^u\{([0-9A-Fa-f]{1,6})\}/.exec(src.slice(i + 1, i + 11))
  if (u !== null) return [String.fromCodePoint(parseInt(u[1]!, 16)), 1 + u[0].length]
  return [ESCAPES[n] ?? n, 2]
}

export function parsePwsh(command: string): Script {
  return new PwshLexer(command).script(0, false)
}
