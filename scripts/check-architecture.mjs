// Two dependency rules for our source modules. This is not a security audit:
// generated import paths, dependency packages, and aliased process.env objects
// need review. TypeScript/build checks still validate unresolved imports.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']
const isSource = file => extensions.some(ext => file.endsWith(ext))
const isUI = file => file.startsWith('src/components/') || file.startsWith('src/app/')
const isCore = file => file.startsWith('src/lib/') || file.startsWith('src/types/')

function importsIn(ast) {
  const imports = new Set()
  const add = node => { if (node && ts.isStringLiteralLike(node)) imports.add(node.text) }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier)
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) add(node.moduleReference.expression)
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal)
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) add(node.arguments[0])
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return [...imports]
}

function resolveLocal(from, specifier, sources) {
  const base = specifier.startsWith('@/') ? `src/${specifier.slice(2)}`
    : specifier.startsWith('.') ? posix.normalize(posix.join(posix.dirname(from), specifier)) : null
  if (!base) return null
  // TS permits a .js import specifier to identify a TypeScript source file.
  const substituted = /\.[cm]?jsx?$/.test(base) ? base.replace(/\.[cm]?jsx?$/, '') : null
  const candidates = [base, ...extensions.map(ext => base + ext),
    ...extensions.map(ext => `${base}/index${ext}`),
    ...(substituted ? extensions.map(ext => substituted + ext) : [])]
  return candidates.find(file => sources.has(file)) ?? null
}

function serverReason(ast, imports) {
  const marker = imports.find(name => name === 'next/headers' || name === 'server-only')
  if (marker) return `imports ${marker}`
  let reason = null
  function visit(node) {
    const isEnv = (ts.isPropertyAccessExpression(node) && node.name.text === 'env'
      || ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'env')
      && ts.isIdentifier(node.expression) && node.expression.text === 'process'
    if (isEnv) {
      const parent = node.parent
      const key = ts.isPropertyAccessExpression(parent) && parent.expression === node ? parent.name.text
        : ts.isElementAccessExpression(parent) && parent.expression === node && ts.isStringLiteralLike(parent.argumentExpression)
          ? parent.argumentExpression.text : null
      if (key === null || !(key.startsWith('NEXT_PUBLIC_') || key === 'NODE_ENV')) {
        reason ??= key === null ? 'reads process.env dynamically or as an object' : `reads private process.env.${key}`
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return reason
}

// A map of repository-relative, slash-separated filenames to source text also
// makes the rules testable with tiny in-memory fixtures and no filesystem writes.
export function analyzeArchitecture(sources) {
  const modules = new Map()
  const violations = []
  for (const [file, source] of [...sources].sort(([a], [b]) => a.localeCompare(b))) {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const declaredImports = importsIn(ast)
    if (isCore(file)) {
      for (const specifier of declaredImports) {
        const target = resolveLocal(file, specifier, sources)
        if (target && isUI(target)) violations.push({ rule: 'core-imports-ui', chain: [file, target], reason: 'lib/types must not depend on app/components, including types' })
      }
    }
    // Erase all type-only dependencies, including ordinary imports used only
    // as types, before traversing the browser runtime graph.
    const runtime = /\.d\.[cm]?ts$/.test(file) ? '' : ts.transpileModule(source, {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.Preserve },
    }).outputText
    const runtimeAst = ts.createSourceFile(file, runtime, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const runtimeImports = importsIn(runtimeAst)
    modules.set(file, {
      client: ast.statements.some(node => ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) && node.expression.text === 'use client'),
      reason: serverReason(runtimeAst, runtimeImports),
      dependencies: runtimeImports.map(name => resolveLocal(file, name, sources)).filter(Boolean),
    })
  }

  // A shared BFS reports a shortest client-to-server chain for each reachable
  // server module instead of repeating the same leak for every client page.
  const roots = [...modules].filter(([, entry]) => entry.client).map(([file]) => file)
  const queue = roots.map(file => [file])
  const visited = new Set()
  for (let index = 0; index < queue.length; index++) {
    const chain = queue[index]
    const file = chain.at(-1)
    if (visited.has(file)) continue
    visited.add(file)
    const entry = modules.get(file)
    if (entry.reason) {
      violations.push({ rule: 'client-imports-server', chain, reason: entry.reason })
      continue
    }
    for (const target of entry.dependencies) queue.push([...chain, target])
  }
  return { files: modules.size, clientRoots: roots.length, violations }
}

export function checkArchitecture(root) {
  const sources = new Map()
  function read(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name)
      if (entry.isDirectory()) read(file)
      else if (isSource(file)) sources.set(relative(root, file).replaceAll('\\', '/'), readFileSync(file, 'utf8'))
    }
  }
  read(join(root, 'src'))
  return analyzeArchitecture(sources)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkArchitecture(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
  for (const violation of result.violations) {
    console.error(`[${violation.rule}] ${violation.chain.join(' -> ')}\n  ${violation.reason}`)
  }
  if (result.violations.length) process.exitCode = 1
  else console.log(`Architecture checks passed (${result.files} source files, ${result.clientRoots} client entry points).`)
}
