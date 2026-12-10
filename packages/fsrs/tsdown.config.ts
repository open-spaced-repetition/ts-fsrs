import path from 'node:path'
import { defineConfig } from 'tsdown'

const alias = { '@': path.resolve(import.meta.dirname, 'src') }
const env = {
  TS_FSRS_DISABLE_ROUNDING: false,
}

export default defineConfig([
  {
    alias,
    env,
    entry: {
      index: 'src/index.ts',
      error: 'src/error.ts',
      'middlewares/index': 'src/middlewares/index.ts',
      'models/fsrs-3': 'src/models/fsrs-3/index.ts',
      'models/fsrs-4': 'src/models/fsrs-4/index.ts',
      'models/fsrs-4dot5': 'src/models/fsrs-4dot5/index.ts',
      'models/fsrs-5': 'src/models/fsrs-5/index.ts',
      'models/fsrs-6': 'src/models/fsrs-6/index.ts',
      'models/fsrs-7': 'src/models/fsrs-7/index.ts',
      reschedule: 'src/reschedule/index.ts',
    },
    format: ['esm', 'cjs'],
    outDir: 'dist',
    dts: true,
    deps: {
      dts: {
        alwaysBundle: [
          '@open-spaced-repetition/srs-kit',
          '@open-spaced-repetition/srs-kit/**',
        ],
      },
    },
    clean: true,
    tsconfig: 'tsconfig.build.json',
    sourcemap: 'hidden',
    minify: false,
    target: 'node20',
    platform: 'node',
    shims: false,
  },
  {
    alias,
    env,
    entry: { index: 'src/index.ts' },
    format: ['umd'],
    outDir: 'dist',
    globalName: 'FSRS',
    platform: 'browser',
    deps: {
      alwaysBundle: [
        '@open-spaced-repetition/srs-kit',
        '@open-spaced-repetition/srs-kit/**',
      ],
    },
    sourcemap: false,
    minify: false,
    target: 'es2017',
    outputOptions: { codeSplitting: false },
    outExtensions: () => ({ js: '.js' }),
  },
])
