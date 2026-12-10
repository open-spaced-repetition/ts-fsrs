import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const rootDir = dirname(fileURLToPath(import.meta.url))
const wasip1Dir = join(rootDir, 'npm/wasm32-wasip1')

const wasip1Subpaths = ['./workerd', './wasm', './wasm.wasm']
const rootMetadata = new Set([
  'CHANGELOG.md',
  'LICENSE',
  'README.md',
  'README_CN.md',
  'README_JA.md',
  'package.json',
])
const wasip1Exports = ['.', ...wasip1Subpaths]
const nextStateRatings = ['again', 'hard', 'good', 'easy']
const wasip1Loaders = [
  'fsrs-binding.wasip1.cjs',
  'fsrs-binding.wasip1-browser.js',
  'fsrs-binding.wasip1-deferred.js',
]
const wasip1Dependency = '@open-spaced-repetition/binding-wasm32-wasip1'

function readPackageJson(packageDir) {
  return JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
}

function packFiles(packageDir) {
  const [{ files }] = JSON.parse(
    execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: packageDir,
      encoding: 'utf8',
    })
  )
  return new Set(files.map(({ path }) => path))
}

function assertPackageFiles(label, packageJson, tarballFiles) {
  assert(Array.isArray(packageJson.files), `${label} package has no files list`)
  for (const file of packageJson.files) {
    assert(tarballFiles.has(file), `${label} tarball is missing ${file}`)
  }
}

function assertRootPackage(packageJson, tarballFiles) {
  for (const subpath of wasip1Subpaths) {
    assert.equal(
      packageJson.exports?.[subpath],
      undefined,
      `Root package must not expose wasip1 entry ${subpath}`
    )
  }

  const browserTarget = packageJson.exports?.['.']?.browser?.replace(
    /^\.\//,
    ''
  )
  assert(
    browserTarget?.startsWith('dist/') && tarballFiles.has(browserTarget),
    `Root package is missing the browser entry in dist: ${browserTarget}`
  )

  const misplacedFiles = [...tarballFiles].filter(
    (file) => !file.startsWith('dist/') && !rootMetadata.has(file)
  )
  assert.equal(
    misplacedFiles.length,
    0,
    `Root package contains files outside dist: ${misplacedFiles.join(', ')}`
  )

  const wasiFiles = [...tarballFiles].filter(
    (file) =>
      file.startsWith('dist/fsrs-binding.wasi') ||
      file.startsWith('dist/fsrs-binding.wasm32-wasi') ||
      file.startsWith('dist/wasi-worker')
  )
  assert.equal(
    wasiFiles.length,
    0,
    `Root package contains WASI flavor files: ${wasiFiles.join(', ')}`
  )

  const browserEntry = readFileSync(join(rootDir, 'dist/browser.js'), 'utf8')
  assert(
    browserEntry.includes(wasip1Dependency),
    'Root browser entry must use the wasm32-wasip1 package'
  )

  const wasiDependencies = Object.keys(
    packageJson.optionalDependencies ?? {}
  ).filter((dependency) => dependency.includes('-wasm32-'))
  assert.deepEqual(
    wasiDependencies,
    [wasip1Dependency],
    `Root package must depend only on ${wasip1Dependency} for WASI`
  )
}

function assertWasip1Package(packageJson, tarballFiles) {
  for (const subpath of wasip1Exports) {
    assert(
      packageJson.exports?.[subpath],
      `Wasip1 package is missing export ${subpath}`
    )
  }
  assert(
    packageJson.cpu == null &&
      packageJson.os == null &&
      ![...tarballFiles].some((file) => file.includes('worker')),
    'Wasip1 package contains a platform or worker constraint'
  )
}

function assertWasip1Loaders() {
  for (const file of wasip1Loaders) {
    const source = readFileSync(join(wasip1Dir, file), 'utf8')
    assert(
      !/new\s+SharedArrayBuffer|new\s+Worker|shared:\s*true/.test(source),
      `Wasip1 loader contains a threaded path: ${file}`
    )
  }
}

function readWasm(path) {
  return new WebAssembly.Module(readFileSync(path))
}

function assertWasip1Wasm(label, wasmModule) {
  const threadedImports = WebAssembly.Module.imports(wasmModule).filter(
    ({ module: moduleName, name: importName }) =>
      importName.startsWith('pthread_') ||
      importName === '__wasi_init_tp' ||
      (moduleName === 'wasi' && importName === 'thread-spawn')
  )
  assert.equal(
    threadedImports.length,
    0,
    `${label} WASM contains threaded imports: ${threadedImports
      .map(({ name }) => name)
      .join(', ')}`
  )
}

/** Every flavor runs the same Rust, so every entry must agree bit for bit. */
function nextStatesSnapshot(label, FSRSBinding) {
  const states = new FSRSBinding().nextStates(null, 0.9, 0)
  return nextStateRatings.map((rating) => {
    const state = states[rating]
    assert(state != null, `${label} returned no ${rating} state`)
    return [
      rating,
      state.interval,
      state.memory.stability,
      state.memory.difficulty,
    ]
  })
}

function smokeTestWasip1Entry() {
  const binding = require('@open-spaced-repetition/binding-wasm32-wasip1')
  for (const name of ['computeParameters', 'evaluateWithTimeSeriesSplits']) {
    assert.equal(
      typeof binding[name],
      'function',
      `Wasip1 default entry is missing ${name}`
    )
  }
  for (const name of [
    'computeParametersSync',
    'evaluateWithTimeSeriesSplitsSync',
  ]) {
    assert.equal(
      binding[name],
      undefined,
      `Wasip1 default entry still exposes ${name}`
    )
  }
  return nextStatesSnapshot('Wasip1 default entry', binding.FSRSBinding)
}

function collectVersions(tree, name, versions = new Set()) {
  for (const [dependency, node] of Object.entries(tree.dependencies ?? {})) {
    if (dependency === name && node.version) versions.add(node.version)
    collectVersions(node, name, versions)
  }
  return versions
}

/**
 * Install the packed package with npm, which nests a second copy of a peer
 * whose range excludes the pinned version (pnpm only warns). Mixed Emnapi
 * copies break loading, e.g. `this.bridge.setLastError is not a function`.
 */
function smokeTestNpmInstall() {
  const consumerDir = mkdtempSync(join(tmpdir(), 'fsrs-wasip1-npm-'))
  try {
    // pnpm pack resolves `catalog:` ranges, as the release does
    execFileSync('pnpm', ['pack', '--pack-destination', consumerDir], {
      cwd: wasip1Dir,
      stdio: 'ignore',
    })
    const tarball = readdirSync(consumerDir).find((file) =>
      file.endsWith('.tgz')
    )
    assert(tarball, 'pnpm pack produced no wasm32-wasip1 tarball')
    writeFileSync(
      join(consumerDir, 'package.json'),
      JSON.stringify({
        private: true,
        dependencies: { [wasip1Dependency]: `file:./${tarball}` },
      })
    )
    execFileSync(
      'npm',
      ['install', '--no-audit', '--no-fund', '--ignore-scripts'],
      { cwd: consumerDir, stdio: 'ignore' }
    )
    const tree = JSON.parse(
      execFileSync('npm', ['ls', '--all', '--json'], {
        cwd: consumerDir,
        encoding: 'utf8',
      })
    )
    for (const name of ['@emnapi/core', '@emnapi/runtime']) {
      const versions = [...collectVersions(tree, name)]
      assert.equal(
        versions.length,
        1,
        `npm install resolved multiple ${name} versions: ${versions.join(', ')}`
      )
    }
    return nextStatesSnapshot(
      'npm-installed wasm32-wasip1 package',
      createRequire(join(consumerDir, 'package.json'))(wasip1Dependency)
        .FSRSBinding
    )
  } finally {
    rmSync(consumerDir, { recursive: true, force: true })
  }
}

async function smokeTestWorkerd(wasmModule) {
  const { createInstance } = await import(
    '@open-spaced-repetition/binding-wasm32-wasip1/workerd'
  )
  const instance = await createInstance(wasmModule)
  try {
    assert.equal(
      instance.memory.buffer.byteLength,
      1024 * 65536,
      'Wasip1 workerd loader must use 1024 initial memory pages'
    )
    return nextStatesSnapshot(
      'Wasip1 workerd facade',
      instance.exports.FSRSBinding
    )
  } finally {
    await instance.dispose()
  }
}

const rootPackage = readPackageJson(rootDir)
const wasip1Package = readPackageJson(wasip1Dir)
const rootFiles = packFiles(rootDir)
const wasip1Files = packFiles(wasip1Dir)

assertRootPackage(rootPackage, rootFiles)
assertPackageFiles('Wasip1', wasip1Package, wasip1Files)
assertWasip1Package(wasip1Package, wasip1Files)
assertWasip1Loaders()

const wasip1Wasm = readWasm(join(wasip1Dir, 'fsrs-binding.wasm32-wasip1.wasm'))
assertWasip1Wasm('Wasip1 package', wasip1Wasm)
const wasip1States = smokeTestWasip1Entry()
assert.deepEqual(
  await smokeTestWorkerd(wasip1Wasm),
  wasip1States,
  'Wasip1 workerd facade disagrees with the default entry'
)
assert.deepEqual(
  smokeTestNpmInstall(),
  wasip1States,
  'npm-installed wasm32-wasip1 package disagrees with the default entry'
)
