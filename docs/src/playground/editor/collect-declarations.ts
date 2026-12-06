import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PlaygroundDeclaration } from './declarations'

/**
 * Drops `suffix` from the declarations' own relative imports.
 *
 * The bundled declarations point at siblings as `./chunk.mjs`, which Node10 —
 * the resolver Monaco uses — cannot map onto the `.d.ts` files published here.
 * Those failures are invisible: `skipLibCheck` hides the unresolved modules,
 * and the missing types degrade generics into `any`, so an example only shows
 * up as a spurious "implicitly has an 'any' type" on an unrelated line.
 */
function rewriteRelativeSpecifiers(
  content: string,
  suffix: 'js' | 'mjs'
): string {
  return content
    .replace(new RegExp(`(from\\s+")(\\.[^"]*?)\\.${suffix}(")`, 'g'), '$1$2$3')
    .replace(
      new RegExp(`(import\\(")(\\.[^"]*?)\\.${suffix}("\\))`, 'g'),
      '$1$2$3'
    )
}

function collectModuleDeclarations(
  sourceRoot: string,
  virtualRoot: string
): PlaygroundDeclaration[] {
  const declarations: PlaygroundDeclaration[] = []
  if (!existsSync(sourceRoot)) return declarations

  const visit = (directory: string) => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) => left.name.localeCompare(right.name)
    )

    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        visit(absolutePath)
        continue
      }
      if (!entry.isFile() || !entry.name.endsWith('.d.mts')) continue

      const relativePath = path
        .relative(sourceRoot, absolutePath)
        .split(path.sep)
        .join('/')

      // Published only under `.d.ts`, never the original `.d.mts`. The package
      // exports extensionless subpaths such as `ts-fsrs/models/fsrs-6`, and
      // Monaco resolves with Node10: given a `.d.mts` entry it treats the
      // module as ESM and auto-import writes `ts-fsrs/models/fsrs-6.mjs`, a
      // specifier the package does not expose and the runner cannot resolve.
      declarations.push({
        content: rewriteRelativeSpecifiers(
          readFileSync(absolutePath, 'utf8'),
          'mjs'
        ),
        filePath: `${virtualRoot}/${relativePath}`.replace(
          /\.d\.mts$/,
          '.d.ts'
        ),
      })
    }
  }

  visit(sourceRoot)
  return declarations
}

/**
 * Collects the declarations `import … from 'zod'` can reach. The `.d.ts` set
 * types the ESM build the Worker runs, and the re-export graph leaves out the
 * v3 tree and the mini build.
 */
function collectZodDeclarations(): PlaygroundDeclaration[] {
  const packageRoot = path.dirname(
    createRequire(import.meta.url).resolve('zod/package.json')
  )
  const declarations: PlaygroundDeclaration[] = []
  const collected = new Set<string>()
  const pending = ['index.d.ts']

  while (pending.length > 0) {
    const relative = pending.pop()
    if (relative === undefined || collected.has(relative)) continue
    collected.add(relative)

    const content = readFileSync(path.join(packageRoot, relative), 'utf8')
    declarations.push({
      content: rewriteRelativeSpecifiers(content, 'js'),
      filePath: `file:///node_modules/zod/${relative}`,
    })

    const directory = path.dirname(path.join(packageRoot, relative))
    for (const [, specifier] of content.matchAll(/from\s+"(\.[^"]+)"/g)) {
      const target = path.join(directory, specifier.replace(/\.js$/, ''))
      const candidate = existsSync(`${target}.d.ts`)
        ? `${target}.d.ts`
        : path.join(target, 'index.d.ts')
      if (existsSync(candidate)) {
        pending.push(
          path.relative(packageRoot, candidate).split(path.sep).join('/')
        )
      }
    }
  }

  return declarations
}

export function collectPlaygroundDeclarations(
  workspaceRoot: string
): PlaygroundDeclaration[] {
  const bindingDeclaration = path.join(
    workspaceRoot,
    'packages/binding/dist/fsrs-binding.wasip1.d.cts'
  )
  if (!existsSync(bindingDeclaration)) {
    throw new Error(
      `Missing WASIP1 binding declaration: ${bindingDeclaration}. Run "pnpm docs:dev" or "pnpm docs:build" from the repository root; they build the binding first.`
    )
  }

  const temporalEntry = fileURLToPath(
    import.meta.resolve('temporal-polyfill/global')
  )
  const temporalRequire = createRequire(temporalEntry)
  const temporalDeclarations = [
    ['temporal-polyfill/global', temporalEntry],
    [
      'temporal-polyfill/types/global',
      fileURLToPath(import.meta.resolve('temporal-polyfill/types/global')),
    ],
    ['temporal-spec/global', temporalRequire.resolve('temporal-spec/global')],
  ].map(([specifier, entry]) => ({
    content: readFileSync(entry.replace(/(?:\.esm)?\.js$/, '.d.ts'), 'utf8'),
    filePath: `file:///node_modules/${specifier}.d.ts`,
  }))

  return [
    ...collectModuleDeclarations(
      path.join(workspaceRoot, 'packages/fsrs/dist'),
      'file:///node_modules/ts-fsrs'
    ),
    {
      // Published under the platform-agnostic package name: the wasm32-wasip1
      // build is one of the binding's optional platform artifacts, not the
      // specifier applications import.
      content: readFileSync(bindingDeclaration, 'utf8'),
      filePath:
        'file:///node_modules/@open-spaced-repetition/binding/index.d.ts',
    },
    ...collectZodDeclarations(),
    ...temporalDeclarations,
  ]
}
