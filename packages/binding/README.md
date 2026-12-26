# @open-spaced-repetition/binding

[![npm version](https://img.shields.io/npm/v/@open-spaced-repetition/binding.svg?style=flat-square&logo=npm)](https://www.npmjs.com/package/@open-spaced-repetition/binding)
[![monthly downloads](https://img.shields.io/npm/dm/%40open-spaced-repetition%2Fbinding?style=flat-square)](https://www.npmjs.com/package/@open-spaced-repetition/binding)
[![total downloads](https://img.shields.io/npm/dt/%40open-spaced-repetition%2Fbinding?style=flat-square)](https://www.npmjs.com/package/@open-spaced-repetition/binding)

[Introduction](./README.md) | [简体中文](./README_CN.md) | [はじめに](./README_JA.md)

`@open-spaced-repetition/binding` provides high-performance FSRS tooling powered by `fsrs-rs` and `napi-rs`.

Use it when you need:

- parameter optimization from review history
- CSV-to-FSRS item conversion
- learning and relearning step recommendation
- WASI-based execution in Node.js or custom browser pipelines

> **Public beta notice**: this package is in public testing and its API may change between releases.

## Requirements

- Node.js `>=24`

The native entry point loads a Node-API addon. The Android arm64 package, `@open-spaced-repetition/binding-android-arm64`, provides a binary for Node-API hosts on Android. React Native apps can use weights computed on a Node.js server. On iOS, the single-threaded WASI package can also run inside a WebKit WebView. See the [React Native and Expo guide](https://open-spaced-repetition.github.io/ts-fsrs/guide/react-native#training-fsrs-parameters) for setup and usage.

## Installation

```bash
npm install @open-spaced-repetition/binding
pnpm install @open-spaced-repetition/binding
yarn add @open-spaced-repetition/binding
bun add @open-spaced-repetition/binding
```

## Optimize Parameters

```ts
import { readFileSync } from 'node:fs'
import {
  computeParameters,
  convertCsvToFsrsItems,
} from '@open-spaced-repetition/binding'

const csvBuffer = readFileSync('./revlog.csv')
const modelVersion = 'FSRS-7' // 'FSRS-7' (default) or 'FSRS-6'
const items = convertCsvToFsrsItems(csvBuffer, 4, 'Asia/Shanghai', modelVersion)

const parameters = await computeParameters(items, {
  enableShortTerm: true,
  modelVersion,
  numRelearningSteps: 1,
  timeout: 500,
  progress: (current, total) => {
    console.log(`${current}/${total}`)
  },
})

console.log(parameters)
```

Pass the same `modelVersion` to `convertCsvToFsrsItems(data, nextDayStartsAt, timezoneOrOffset, modelVersion)` and `computeParameters`. The default is FSRS7, using fractional study days normalized to each study day’s actual duration between local rollover boundaries (including DST). Select FSRS6 explicitly to use whole study days.

With the WASI Preview 1 target (`wasm32-wasip1`), `computeParameters` and `evaluateWithTimeSeriesSplits` run synchronously on the current worker and wrap the completed result in a `Promise` for API compatibility. In browser applications, call these methods from a dedicated Worker so the main thread stays responsive. Progress callbacks are supported; return `false` to stop the operation.

### CSV Timezone Input

The third `convertCsvToFsrsItems` argument is `timezoneOrOffset`.

- Pass an IANA timezone name, such as `'Asia/Shanghai'` or `'America/New_York'`, when you want the conversion to account for DST for each review at the time it was reviewed.
- Pass a fixed UTC offset in minutes, such as `480` for UTC+08:00 or `-300` for UTC-05:00, when the source data should use the same offset for every review timestamp.

```ts
const itemsWithTimezone = convertCsvToFsrsItems(csvBuffer, 4, 'Asia/Shanghai')
const itemsWithFixedOffset = convertCsvToFsrsItems(csvBuffer, 4, 480)
```

## Recommend Learning Steps

```ts
import { readFileSync } from 'node:fs'
import { computeOptimalSteps } from '@open-spaced-repetition/binding'

const csvBuffer = readFileSync('./revlog.csv')
const stepStats = computeOptimalSteps(csvBuffer, 0.9, 0.5)

console.log(stepStats.recommendedLearningSteps)
console.log(stepStats.recommendedRelearningSteps)
```

The third argument must be a numeric decay in the range of `[0.1, 1]`: FSRS-4 uses `1`, FSRS-4.5/5 uses `0.5`, and FSRS-6 uses `weights[20]`. Parameter arrays are not accepted. This estimator is not usable with FSRS-3 (exponential curve) or FSRS-7 (dual-trace curve).

Due to technical limitations, at most two learning steps and one relearning step can be recommended. This does not mean you need that many steps, and it does not mean they are always sufficient. It is also possible that no steps are recommended when the data is not suitable.

If you are already using more steps with FSRS, be careful when changing the number of steps. Reducing the number of steps can significantly lower retention, and FSRS may need a long time to adapt to the new step configuration.

## WASI in Browsers

Install the WASI package and import it from a dedicated Worker:

```bash
pnpm add @open-spaced-repetition/binding-wasm32-wasip1
```

```ts
// training.worker.ts
import {
  computeParameters,
  FSRSBindingItem,
  FSRSBindingReview,
} from '@open-spaced-repetition/binding-wasm32-wasip1'

const item = new FSRSBindingItem([
  new FSRSBindingReview(3, 0),
  new FSRSBindingReview(4, 1),
])

const parameters = await computeParameters([item], {
  enableShortTerm: true,
  numRelearningSteps: 1,
})

postMessage(parameters)
```

The `wasm32-wasip1` target does not need `SharedArrayBuffer` or COOP/COEP headers.

> [!IMPORTANT]
> Make sure your framework does not prebundle the package in a way that excludes WASM files. For example, in Vite:

```ts
// vite.config.ts
import { defineConfig } from 'vite'

export default defineConfig({
  worker: { format: 'es' },
  optimizeDeps: {
    exclude: ['@open-spaced-repetition/binding-wasm32-wasip1'],
  },
})
```

In Next.js, add `@open-spaced-repetition/binding` to `serverExternalPackages`.

Example plugin running WASI training in the browser:

- [FSRS Parameter Optimizer (Chrome Web Store)](https://chromewebstore.google.com/detail/fsrs-parameter-optimizer/hkbooedgcdmlhjgbljkgmdmfggklkmji)

## Notes

- For Cloudflare Workers/workerd, use `@open-spaced-repetition/binding-wasm32-wasip1/workerd` with the `/wasm` module.
- In browsers, call training and evaluation from a dedicated Worker; they block the thread they run on.
- For scheduler-only workloads, use [`ts-fsrs`](https://www.npmjs.com/package/ts-fsrs).

## Examples

- Training script: [packages/binding-test/src/examples/simple.ts](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/binding-test/src/examples/simple.ts)
- Next.js training example: [examples/nextjs](https://github.com/open-spaced-repetition/ts-fsrs/tree/main/examples/nextjs)

## Documentation

- Repository overview: [github.com/open-spaced-repetition/ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs#readme)
- Full scheduler package README: [ts-fsrs](https://www.npmjs.com/package/ts-fsrs)
- Contribution guide: [CONTRIBUTING.md](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/CONTRIBUTING.md)
- Simplified Chinese README: [README_CN.md](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/binding/README_CN.md)
- Japanese README: [README_JA.md](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/binding/README_JA.md)
