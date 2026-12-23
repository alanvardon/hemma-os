import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'

// Guard for Edge Function dependencies (plan 170). A deploy does not read
// deno.lock, so the version in each specifier is all that decides what runs
// next to the service key: every non-relative import must name an exact one.

const dir = new URL('../../../supabase/functions/', import.meta.url)

const EXACT_NPM = /^npm:(@[a-z0-9._-]+\/)?[a-z0-9._-]+@\d+\.\d+\.\d+$/
const SUPABASE_JS = 'npm:@supabase/supabase-js@'

function isAllowed(specifier: string): boolean {
  return /^\.\.?\//.test(specifier) || EXACT_NPM.test(specifier)
}

/** Every module specifier in a source file. Comments and strings are ignored. */
function specifiers(source: string): string[] {
  const found: string[] = []
  // A dynamic import of anything but a string literal is reported as written,
  // so that it fails the check instead of passing unseen.
  const add = (node: ts.Node) => found.push(ts.isStringLiteralLike(node) ? node.text : node.getText())
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      add(node.moduleSpecifier)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0])
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal)
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest, true))
  return found
}

const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.ts'))
  .map((path) => ({ path, specifiers: specifiers(readFileSync(new URL(path, dir), 'utf8')) }))

describe('the import matching', () => {
  it('finds every kind of import and re-export, and skips comments', () => {
    const source = `
      // import x from 'https://esm.sh/in-a-line-comment'
      /* export * from 'https://esm.sh/in-a-block-comment' */
      const text = "import x from 'https://esm.sh/in-a-string'"
      import a from './a.ts'
      import type { B } from '../b.ts'
      import './side-effect.ts'
      export { c } from 'npm:c@1.0.0'
      export * from 'npm:d@1.0.0'
      type E = import('npm:e@1.0.0').E
      const f = await import('npm:f@1.0.0')
      const g = await import(name)
    `
    expect(specifiers(source)).toEqual([
      './a.ts',
      '../b.ts',
      './side-effect.ts',
      'npm:c@1.0.0',
      'npm:d@1.0.0',
      'npm:e@1.0.0',
      'npm:f@1.0.0',
      'name',
    ])
  })

  it.each(['./logic.ts', '../_shared/resend.ts', 'npm:x@2.1.0', 'npm:@supabase/supabase-js@2.110.0'])(
    'allows %s',
    (specifier) => {
      expect(isAllowed(specifier)).toBe(true)
    },
  )

  it.each([
    'https://esm.sh/@supabase/supabase-js@2',
    'https://esm.sh/@supabase/supabase-js@2.110.0',
    'npm:x@2',
    'npm:x@2.1',
    'npm:x@^2.1.0',
    'npm:x@~2.1.0',
    'npm:x@latest',
    'npm:x',
    'npm:@supabase/supabase-js',
    'jsr:@supabase/supabase-js@2.110.0',
    '@supabase/supabase-js',
    'name',
  ])('rejects %s', (specifier) => {
    expect(isAllowed(specifier)).toBe(false)
  })
})

describe('Edge Function imports', () => {
  it('are all relative or pinned to an exact npm version', () => {
    expect(files.length).toBeGreaterThan(0)
    const rejected = files.flatMap((file) =>
      file.specifiers.filter((s) => !isAllowed(s)).map((s) => `${file.path}: ${s}`),
    )
    expect(rejected).toEqual([])
  })

  it('pin supabase-js in one file, at the version in deno.lock', () => {
    const pins = files.flatMap((file) =>
      file.specifiers
        .filter((s) => s.startsWith(SUPABASE_JS))
        .map((s) => ({ path: file.path, version: s.slice(SUPABASE_JS.length) })),
    )
    expect(pins.map((pin) => pin.path)).toEqual(['_shared/supabase.ts'])

    const lock = JSON.parse(readFileSync(new URL('deno.lock', dir), 'utf8'))
    expect(Object.keys(lock.npm)).toContain(`@supabase/supabase-js@${pins[0].version}`)
  })
})
