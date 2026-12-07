import path from 'node:path'
import { getTokenAtPosition, type Node, NodeFlags } from 'typescript/ast'
import {
  isIdentifier,
  isTypeAliasDeclaration,
  isVariableDeclaration,
} from 'typescript/ast/is'
import { API, NodeBuilderFlags, type Project, type Type } from 'typescript/sync'
import { afterAll } from 'vitest'

if (globalThis.Temporal === undefined) {
  await import('temporal-polyfill/global')
}

// Type-display test infrastructure (project created lazily on first access)

const packageRoot = path.resolve(import.meta.dirname)
const configPath = path.join(packageRoot, 'tsconfig.json')

let api: API | undefined
let project: Project | undefined

afterAll(() => {
  api?.close()
  api = undefined
  project = undefined
})

const typeDisplayFlags =
  NodeBuilderFlags.NoTruncation | NodeBuilderFlags.MultilineObjectLiterals

function variableDeclarationListKind(flags: NodeFlags): string {
  if ((flags & NodeFlags.Const) !== 0) {
    return 'const'
  }

  if ((flags & NodeFlags.Let) !== 0) {
    return 'let'
  }

  return 'var'
}

function renderType(svc: Project, type: Type, node: Node, flags: number) {
  const typeNode = svc.checker.typeToTypeNode(type, node, flags)

  if (!typeNode) {
    throw new Error(`Unable to render type for "${node.getText()}"`)
  }

  return api!.printer.printNode(typeNode).replaceAll(/import\("[^"]+"\)\./g, '')
}

globalThis.getTypeDisplayService = () => {
  if (!project) {
    api ??= new API({ cwd: packageRoot })
    const { fileNames, options } = api.parseConfigFile(configPath)
    project = api.createProgram(fileNames, options).getProject()
  }

  return project
}

globalThis.quickInfoAt = (svc, rel, marker) => {
  const sourceFile = svc.program.getSourceFile(path.join(packageRoot, rel))

  if (!sourceFile) {
    throw new Error(`Missing TypeScript source file: ${rel}`)
  }

  const markerStart = sourceFile.text.indexOf(marker)
  if (markerStart === -1) {
    throw new Error(`Missing marker "${marker}" in ${rel}`)
  }

  const name = getTokenAtPosition(sourceFile, markerStart + marker.length - 1)

  if (!isIdentifier(name)) {
    throw new Error(`Expected "${marker}" in ${rel} to be an identifier`)
  }

  const declaration = name.parent
  const type = svc.checker.getTypeAtLocation(name)

  if (isVariableDeclaration(declaration) && declaration.name === name) {
    const kind = variableDeclarationListKind(declaration.parent.flags)
    return `${kind} ${name.text}: ${renderType(svc, type, name, typeDisplayFlags)}`
  }

  if (isTypeAliasDeclaration(declaration) && declaration.name === name) {
    const flags = typeDisplayFlags | NodeBuilderFlags.InTypeAlias
    return `type ${name.text} = ${renderType(svc, type, name, flags)}`
  }

  throw new Error(
    `Expected "${marker}" in ${rel} to name a variable or type alias`
  )
}
