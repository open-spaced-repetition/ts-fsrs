# @open-spaced-repetition/binding

[Introduction](./README.md) | [简体中文](./README_CN.md) | [はじめに](./README_JA.md)

[![npm version](https://img.shields.io/npm/v/@open-spaced-repetition/binding.svg?style=flat-square&logo=npm)](https://www.npmjs.com/package/@open-spaced-repetition/binding)
[![monthly downloads](https://img.shields.io/npm/dm/%40open-spaced-repetition%2Fbinding?style=flat-square)](https://www.npmjs.com/package/@open-spaced-repetition/binding)
[![total downloads](https://img.shields.io/npm/dt/%40open-spaced-repetition%2Fbinding?style=flat-square)](https://www.npmjs.com/package/@open-spaced-repetition/binding)

`@open-spaced-repetition/binding` 是一个基于 `fsrs-rs` 与 `napi-rs` 的高性能 FSRS 工具包。

适用场景：

- 根据复习历史优化参数
- 将 CSV 转换为 FSRS 训练数据
- 推荐学习步骤和重新学习步骤
- 在 Node.js 或自定义浏览器流水线中使用 WASI

> **Beta 提示**：该包仍在公开测试中，API 未来可能发生变化。

## 要求

- Node.js `>=24`

原生入口点会加载一个 Node-API 插件。Android arm64 包 `@open-spaced-repetition/binding-android-arm64` 为 Android 上的 Node-API 宿主提供了二进制文件。React Native 应用可以使用在 Node.js 服务器上计算的权重。在 iOS 上，单线程 WASI 包也可以在 WebKit WebView 中运行。安装与使用方法请参阅 [React Native 与 Expo 指南](https://open-spaced-repetition.github.io/ts-fsrs/zh-CN/guide/react-native#训练-fsrs-参数)。

## 安装

```bash
npm install @open-spaced-repetition/binding
pnpm install @open-spaced-repetition/binding
yarn add @open-spaced-repetition/binding
bun add @open-spaced-repetition/binding
```

## 优化参数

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

请为 `convertCsvToFsrsItems(data, nextDayStartsAt, timezoneOrOffset, modelVersion)` 和 `computeParameters` 传入相同的 `modelVersion`。默认 FSRS7 按当地换日边界之间的实际学习日长度（包含夏令时）计算小数天，保留当天内的间隔；显式选择 FSRS6 时使用整数学习日。

使用 WASI Preview 1 目标（`wasm32-wasip1`）时，`computeParameters` 和 `evaluateWithTimeSeriesSplits` 会在当前 Worker 中同步执行，完成后的结果再包装成 `Promise` 以保持 API 兼容。在浏览器应用中，请从独立的 Worker 调用这些方法，避免阻塞主线程。该模式支持进度回调；回调返回 `false` 可以停止操作。

### CSV 时区参数

`convertCsvToFsrsItems` 的第三个参数是 `timezoneOrOffset`。

- 传入 IANA 时区名称，例如 `'Asia/Shanghai'` 或 `'America/New_York'`，转换时会按每条复习记录的时间解析对应 UTC 偏移，也会处理夏令时变化。
- 传入固定 UTC 偏移分钟数，例如 `480` 表示 UTC+08:00，`-300` 表示 UTC-05:00。此时所有复习记录都会使用同一个固定偏移。

```ts
const itemsWithTimezone = convertCsvToFsrsItems(csvBuffer, 4, 'Asia/Shanghai')
const itemsWithFixedOffset = convertCsvToFsrsItems(csvBuffer, 4, 480)
```

## 推荐学习步骤

```ts
import { readFileSync } from 'node:fs'
import { computeOptimalSteps } from '@open-spaced-repetition/binding'

const csvBuffer = readFileSync('./revlog.csv')
const stepStats = computeOptimalSteps(csvBuffer, 0.9, 0.5)

console.log(stepStats.recommendedLearningSteps)
console.log(stepStats.recommendedRelearningSteps)
```

第三个参数必须是 `[0.1, 1]` 范围内的数值 decay：FSRS-4 使用 `1`，FSRS-4.5/5 使用 `0.5`，FSRS-6 使用 `weights[20]`。不再接受参数数组。此估算器不适用于 FSRS-3（指数曲线）或 FSRS-7（双曲线）。

由于技术限制，至多只能推荐两个初学间隔和一个重学间隔，这并不意味着你一定需要这么多间隔，也不意味着它们总是足够的。在某些数据量不足或数据不适合的情况下，也可能不会推荐任何步骤。

如果你已经在 FSRS 中使用更多的间隔，请在修改间隔数量时保持谨慎。减少间隔可能会导致保留率显著下降，而 FSRS 也可能需要较长时间来适应新的间隔配置。

## 在浏览器中使用 WASI

安装 WASI 包，并在独立的 Worker 中导入：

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

`wasm32-wasip1` 目标不需要 `SharedArrayBuffer`，也不需要 COOP/COEP 响应头。

> [!IMPORTANT]
> 请确保框架不会以排除 WASM 文件的方式预打包该包。例如在 Vite 中：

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

在 Next.js 中，请把 `@open-spaced-repetition/binding` 加入 `serverExternalPackages`。

在浏览器中运行 WASI 训练的插件示例：

- [FSRS Parameter Optimizer (Chrome Web Store)](https://chromewebstore.google.com/detail/fsrs-parameter-optimizer/hkbooedgcdmlhjgbljkgmdmfggklkmji)

## 说明

- 在 Cloudflare Workers/workerd 中，请配合 `/wasm` 模块使用 `@open-spaced-repetition/binding-wasm32-wasip1/workerd`。
- 在浏览器中，请从独立的 Worker 调用训练与评估；它们会阻塞所在线程。
- 如果你只需要调度功能，请使用 [`ts-fsrs`](https://www.npmjs.com/package/ts-fsrs)。

## 示例

- 训练脚本：[packages/binding-test/src/examples/simple.ts](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/binding-test/src/examples/simple.ts)
- Next.js 训练示例：[examples/nextjs](https://github.com/open-spaced-repetition/ts-fsrs/tree/main/examples/nextjs)

## 文档

- 仓库主页：[github.com/open-spaced-repetition/ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs#readme)
- 调度器包：[`ts-fsrs`](https://www.npmjs.com/package/ts-fsrs)
- 贡献指南：[CONTRIBUTING.md](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/CONTRIBUTING.md)
