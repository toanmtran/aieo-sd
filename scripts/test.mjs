// Run each offline regression suite in its own process. No production
// credentials, live database or paid AI requests are needed.
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const directory = dirname(fileURLToPath(import.meta.url))
const suites = readdirSync(directory).filter(name => /^test-.+\.mjs$/.test(name)).sort()
for (const suite of suites) {
  console.log(`\nRunning ${suite}`)
  const result = spawnSync(process.execPath, [join(directory, suite)], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
console.log(`\n${suites.length} offline regression suites passed.`)
