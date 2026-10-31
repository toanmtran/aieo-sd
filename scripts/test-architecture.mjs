// Dependency-rule fixtures stay in memory; no network or source-tree changes.
import assert from 'node:assert/strict'
import { analyzeArchitecture } from './check-architecture.mjs'

const check = files => analyzeArchitecture(new Map(Object.entries(files))).violations

assert.deepEqual(check({
  'src/app/page.tsx': `'use client'; import { url } from '@/lib/public'; export default () => <p>{url}</p>`,
  'src/lib/public.ts': `export const url = process.env.NEXT_PUBLIC_SUPABASE_URL; console.log(process.env['NODE_ENV'])`,
  'src/lib/private.ts': `export const key = process.env.SUPABASE_SERVICE_ROLE_KEY`,
}), [], 'Public env is allowed and an unreachable server module is harmless')

for (const expression of ['process.env.SECRET', 'process["env"]["SECRET"]', 'process.env[name]', 'process.env']) {
  const errors = check({ 'src/app/page.tsx': `'use client'; export const value = ${expression}` })
  assert.equal(errors.length, 1)
  assert.equal(errors[0].rule, 'client-imports-server')
  assert.deepEqual(errors[0].chain, ['src/app/page.tsx'])
}

const transitive = check({
  'src/app/page.tsx': `'use client'; import { read } from '@/lib/entry'; export default () => read()`,
  'src/lib/entry/index.ts': `export { read } from '../private.js'`,
  'src/lib/private.ts': `export const read = () => process.env.SUPABASE_SERVICE_ROLE_KEY`,
})
assert.equal(transitive.length, 1)
assert.deepEqual(transitive[0].chain, ['src/app/page.tsx', 'src/lib/entry/index.ts', 'src/lib/private.ts'])

assert.deepEqual(check({
  'src/app/page.tsx': `'use client'; import type { A } from '@/lib/private'; import { B } from '@/lib/private'; export const value: A | B = 'safe'`,
  'src/lib/private.ts': `export type A = string; export type B = string; export const key = process.env.SECRET`,
}), [], 'Both explicit and inferred type-only imports are erased')

for (const dependency of [
  `import type { View } from '@/components/View'; export type Model = View`,
  `export type { View } from '@/components/View'`,
  `export type Model = import('@/components/View').View`,
]) {
  for (const source of ['src/lib/model.ts', 'src/types/model.ts']) {
    const errors = check({ [source]: dependency, 'src/components/View.tsx': 'export type View = string' })
    assert.equal(errors.length, 1)
    assert.equal(errors[0].rule, 'core-imports-ui')
  }
}

assert.equal(check({
  'src/lib/model.ts': `export { view } from '../app/page'`,
  'src/app/page.tsx': 'export const view = 1',
})[0].rule, 'core-imports-ui')

for (const serverSource of [
  `import { cookies } from 'next/headers'; export const read = cookies`,
  `import 'server-only'; export const read = () => 'server value'`,
]) {
  const errors = check({
    'src/app/page.tsx': `'use client'; export const load = () => import('../lib/server')`,
    'src/lib/server.ts': serverSource,
  })
  assert.equal(errors.length, 1)
  assert.deepEqual(errors[0].chain, ['src/app/page.tsx', 'src/lib/server.ts'])
}

assert.deepEqual(check({
  'src/app/page.tsx': `'use client'; import { read } from '@/lib/a'; export default read`,
  'src/lib/a.ts': `import { value } from './b'; export const read = () => value`,
  'src/lib/b.ts': `import { read } from './a'; export const value = () => read`,
}), [], 'Cycles do not loop forever or create an unrelated architectural rule')

console.log('Architecture dependency, type-erasure, secret-access and import-chain fixtures passed.')
