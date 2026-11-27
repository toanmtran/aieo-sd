import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)
/** Small offline harness: compile real modules and replace only external boundaries. */
export function createLoader(mocks = {}, globals = {}) {
  const cache = new Map()
  function load(file) {
    file = resolve(file)
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} }
    cache.set(file, module)
    const code = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
    }).outputText
    vm.runInNewContext(code, { module, exports: module.exports, console, setTimeout, clearTimeout,
      Request, Response, TextEncoder, TextDecoder, ReadableStream, URL, ...globals,
      require(name) {
        if (Object.hasOwn(mocks, name)) return mocks[name]
        if (name.startsWith('@/') || name.startsWith('.')) {
          const path = name.startsWith('@/') ? resolve('src', name.slice(2)) : resolve(dirname(file), name)
          const target = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find(existsSync)
          if (!target) throw new Error(`Missing module ${name} from ${file}`)
          return load(target)
        }
        return require(name)
      },
    }, { filename: file })
    return module.exports
  }
  return load
}
