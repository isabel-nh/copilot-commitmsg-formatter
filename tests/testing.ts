import assert from 'node:assert/strict'
import { test } from 'node:test'

type Matchers = { toBe(v: unknown): void; toContain(v: unknown): void; toEqual(v: unknown): void; toBeUndefined(): void }

function matchers(actual: any, negate: boolean): Matchers {
  const check = (ok: boolean, message: string) => assert.ok(negate ? !ok : ok, `${negate ? 'not ' : ''}${message}`)
  return {
    toBeUndefined: () => check(actual === undefined, `expected ${JSON.stringify(actual)} to be undefined`),
    toBe: v => check(Object.is(actual, v), `expected ${JSON.stringify(actual)} to be ${JSON.stringify(v)}`),
    toContain: v => check(typeof actual === 'string' ? actual.includes(v as string) : (actual as unknown[]).includes(v), `expected ${JSON.stringify(actual)} to contain ${JSON.stringify(v)}`),
    toEqual: v => {
      if (negate) assert.notDeepEqual(actual, v)
      else assert.deepEqual(actual, v)
    },
  }
}

export const expect = (actual: unknown) => Object.assign(matchers(actual, false), { not: matchers(actual, true) })
export { test }
