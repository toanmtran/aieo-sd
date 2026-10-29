// Offline checks for private AI configuration, billing, and request guards.
// All values below are synthetic test fixtures, not deployment settings.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
function runtime(env = {}) {
  const cache = new Map()
  let fetches = 0
  function load(relativePath) {
    const filename = resolve(root, relativePath)
    if (cache.has(filename)) return cache.get(filename).exports
    const module = { exports: {} }
    cache.set(filename, module)
    const js = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText
    vm.runInNewContext(js, {
      module, exports: module.exports, process: { env },
      require(specifier) {
        if (specifier === '@/lib/ai-feedback/job-store') return { isAborted: async () => false }
        if (specifier === '@/lib/utils') return { truncate: (s, n) => s.slice(0, n) }
        if (!specifier.startsWith('.')) throw new Error(`Unexpected import: ${specifier}`)
        return load(resolve(dirname(filename), `${specifier}.ts`))
      },
      fetch() { fetches++; throw new Error('Network must not be reached') },
      setTimeout, clearTimeout, AbortController, console,
    }, { filename })
    return module.exports
  }
  return { load, fetches: () => fetches }
}

const fixture = {
  OPENROUTER_API_KEY: 'synthetic-test-key',
  OPENROUTER_MODEL: 'test/feedback-model',
  VENICE_API_KEY: 'synthetic-test-key',
  VENICE_MODEL: 'test-feedback-model',
  OPENROUTER_CHAT_MODEL: 'test/chat-model',
  AI_OPENROUTER_INPUT_RATE_USD_PER_M: '2',
  AI_OPENROUTER_OUTPUT_RATE_USD_PER_M: '6',
  AI_VENICE_INPUT_RATE_USD_PER_M: '3',
  AI_VENICE_OUTPUT_RATE_USD_PER_M: '5',
  AI_FEEDBACK_USD_PER_CREDIT: '0.01',
  AI_FEEDBACK_MARKUP_PERCENT: '200',
  AI_CHAT_INPUT_RATE_USD_PER_M: '2',
  AI_CHAT_CACHED_INPUT_RATE_USD_PER_M: '1',
  AI_CHAT_OUTPUT_RATE_USD_PER_M: '4',
  AI_CHAT_MARKUP_PERCENT: '50',
}

const empty = runtime()
const emptyConfig = empty.load('src/lib/ai-config.ts')
assert.equal(emptyConfig.isFeedbackConfigured('venice'), false)
assert.equal(emptyConfig.isChatConfigured(), false)
empty.load('src/lib/ai-feedback/credits.ts')
empty.load('src/lib/chat/credits.ts')
assert.equal(empty.load('src/lib/chat/limits.ts').MAX_CHAT_INPUT_WORDS > 0, true)

for (const field of Object.keys(fixture).filter(k => k.startsWith('AI_'))) {
  for (const bad of ['', ' ', 'NaN', 'Infinity', '-1']) {
    const config = runtime({ ...fixture, [field]: bad }).load('src/lib/ai-config.ts')
    const isFeedbackField = field.includes('OPENROUTER_') || field.includes('VENICE_') || field === 'AI_FEEDBACK_USD_PER_CREDIT'
    if (isFeedbackField) assert.equal(config.isFeedbackConfigured('venice'), false, field)
    if (!field.includes('OPENROUTER_') && !field.includes('VENICE_')) assert.equal(config.isChatConfigured(), false, field)
  }
}

for (const missing of ['OPENROUTER_CHAT_MODEL', 'AI_CHAT_OUTPUT_RATE_USD_PER_M']) {
  const isolated = runtime({ ...fixture, [missing]: '' })
  const chat = isolated.load('src/lib/chat/openrouter.ts')
  await assert.rejects(chat.streamChatCompletion([], () => {}, new AbortController().signal), /not configured/)
  await assert.rejects(chat.chatCompletionOnce([], 10), /not configured/)
  assert.equal(isolated.fetches(), 0)
}

const configured = runtime(fixture)
const config = configured.load('src/lib/ai-config.ts')
assert.equal(config.isFeedbackConfigured('openrouter'), true)
assert.equal(config.isChatConfigured(), true)
const feedback = configured.load('src/lib/ai-feedback/credits.ts')
const split = { userInput: 1_000_000, userOutput: 1_000_000, appInput: 0, appOutput: 0 }
assert.equal(feedback.tokensToCredits({ byProvider: { venice: split, openrouter: split } }), 1600)
const chat = configured.load('src/lib/chat/credits.ts')
assert.equal(chat.chatTokensToCredits(1_000_000, 1_000_000, 1_000_000), 350)
assert.equal(chat.chatTokensToCredits(1, 0, 0), 1)

const fallback = runtime({ ...fixture, VENICE_MODEL: '' })
assert.equal(fallback.load('src/lib/ai-config.ts').isFeedbackConfigured('venice'), true)
assert.equal(fallback.load('src/lib/ai-feedback/providers.ts').pickAiProviderAttempt('venice').provider, 'openrouter')
const noModels = runtime({ ...fixture, VENICE_MODEL: '', OPENROUTER_MODEL: '' })
assert.equal(noModels.load('src/lib/ai-config.ts').isFeedbackConfigured('venice'), false)
assert.throws(() => noModels.load('src/lib/ai-feedback/providers.ts').pickAiProviderAttempt('venice'), /not configured/)

console.log('AI configuration, request guards, fallback selection, and billing checks passed (offline).')
