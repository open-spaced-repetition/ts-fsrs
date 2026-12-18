# @open-spaced-repetition/binding

[Introduction](./README.md) | [简体中文](./README_CN.md) | [はじめに](./README_JA.md)

[![npm version](https://img.shields.io/npm/v/@open-spaced-repetition/binding.svg?style=flat-square&logo=npm)](https://www.npmjs.com/package/@open-spaced-repetition/binding)
[![monthly downloads](https://img.shields.io/npm/dm/%40open-spaced-repetition%2Fbinding?style=flat-square)](https://www.npmjs.com/package/@open-spaced-repetition/binding)
[![total downloads](https://img.shields.io/npm/dt/%40open-spaced-repetition%2Fbinding?style=flat-square)](https://www.npmjs.com/package/@open-spaced-repetition/binding)

`@open-spaced-repetition/binding` は、`fsrs-rs` と `napi-rs` をベースにした高性能な FSRS ツールキットです。

主な用途：

- レビュー履歴からのパラメータ最適化
- CSV から FSRS 学習データへの変換
- 学習ステップと再学習ステップの推奨
- Node.js や独自のブラウザパイプラインでの WASI 実行

> **公開ベータ注意**：このパッケージは現在公開テスト中であり、API は将来変更される可能性があります。

## 要件

- Node.js `>=24`

ネイティブエントリポイントは Node-API アドオンを読み込みます。Android arm64 用パッケージ `@open-spaced-repetition/binding-android-arm64` は、Android 上の Node-API ホスト向けバイナリを提供します。React Native アプリでは、Node.js サーバー上で計算した重みを利用できます。iOS では、シングルスレッドの WASI パッケージを WebKit WebView 内で実行することもできます。セットアップと使用方法については、[React Native と Expo ガイド](https://open-spaced-repetition.github.io/ts-fsrs/ja-JP/guide/react-native#fsrs-パラメーターの学習)を参照してください。

## インストール

```bash
npm install @open-spaced-repetition/binding
pnpm install @open-spaced-repetition/binding
yarn add @open-spaced-repetition/binding
bun add @open-spaced-repetition/binding
```

## パラメータ最適化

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

`convertCsvToFsrsItems(data, nextDayStartsAt, timezoneOrOffset, modelVersion)` と `computeParameters` には同じ `modelVersion` を指定してください。既定の FSRS7 は現地の学習日境界間の実際の長さ（夏時間を含む）で正規化した小数日数を使い、同日内の間隔も保持します。整数の学習日を使う場合は FSRS6 を明示的に指定してください。

WASI Preview 1 のどちらのターゲット（`wasm32-wasip1` または `wasm32-wasip1-threads`）でも、`computeParameters` と `evaluateWithTimeSeriesSplits` は現在の Worker 上で同期的に実行され、完了した結果を API 互換性のため `Promise` にラップして返します。ブラウザではメインスレッドをブロックしないよう、専用 Worker からこれらのメソッドを呼び出してください。進捗コールバックにも対応しており、`false` を返すと処理を停止できます。

### CSV のタイムゾーン入力

`convertCsvToFsrsItems` の 3 番目の引数は `timezoneOrOffset` です。

- `'Asia/Shanghai'` や `'America/New_York'` のような IANA タイムゾーン名を渡すと、各レビュー時刻ごとに正しい UTC オフセットを解決し、夏時間の変化も反映します。
- `480` を UTC+08:00、`-300` を UTC-05:00 とする固定 UTC オフセット分数を渡すと、すべてのレビュー時刻に同じ固定オフセットを使います。

```ts
const itemsWithTimezone = convertCsvToFsrsItems(csvBuffer, 4, 'Asia/Shanghai')
const itemsWithFixedOffset = convertCsvToFsrsItems(csvBuffer, 4, 480)
```

## 学習ステップの推奨

```ts
import { readFileSync } from 'node:fs'
import { computeOptimalSteps } from '@open-spaced-repetition/binding'

const csvBuffer = readFileSync('./revlog.csv')
const stepStats = computeOptimalSteps(csvBuffer, 0.9, 0.5)

console.log(stepStats.recommendedLearningSteps)
console.log(stepStats.recommendedRelearningSteps)
```

3 番目の引数は `[0.1, 1]` の数値 decay です。FSRS-4 は `1`、FSRS-4.5/5 は `0.5`、FSRS-6 は `weights[20]` を使います。パラメータ配列は受け付けません。FSRS-3（指数曲線）と FSRS-7（二重トレース曲線）には適用できません。

技術的な制約により、推奨できるのは最大で初学ステップ 2 つと再学習ステップ 1 つまでです。これはその数のステップが必須という意味でも、常に十分という意味でもありません。データ量が不足している場合や、データが推奨に適さない場合は、ステップが推奨されないこともあります。

すでに FSRS でより多くのステップを使っている場合は、ステップ数を変更する際に注意してください。ステップ数を減らすと保持率が大きく下がる可能性があり、FSRS が新しいステップ構成に適応するまで長い時間がかかることがあります。

## WASI の動的初期化

この構成を使う前に、WASI アセット用パッケージを手動でインストールする必要があります:

```bash
pnpm add @open-spaced-repetition/binding-wasm32-wasi
```

Vite では、WASM を `?url`、worker を `?worker` で読み込み、動的エントリ経由でオプティマイザーを初期化できます。

```ts
import { initOptimizer } from '@open-spaced-repetition/binding/dynamic-wasi'
import wasmUrl from '@open-spaced-repetition/binding-wasm32-wasi/fsrs-binding.wasm32-wasi.wasm?url'
import WasiWorker from '@open-spaced-repetition/binding-wasm32-wasi/wasi-worker-browser.mjs?worker'

const binding = await initOptimizer({
  wasm: wasmUrl,
  worker: () => new WasiWorker(),
})

const item = new binding.FSRSBindingItem([
  new binding.FSRSBindingReview(3, 0),
  new binding.FSRSBindingReview(4, 1),
])

const parameters = await binding.computeParameters([item], {
  enableShortTerm: true,
  numRelearningSteps: 1,
})

console.log(parameters)
```

ブラウザでこの構成をデプロイする場合は、worker と WASM の読み込み時に cross-origin isolation の問題を避けるため、cross-origin isolation を有効にすることを推奨します。通常はレスポンスヘッダーに次の 2 つを設定します。

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

ブラウザ内トレーニングで dynamic WASI を使っている実例プラグイン:

- [FSRS Parameter Optimizer (Chrome Web Store)](https://chromewebstore.google.com/detail/fsrs-parameter-optimizer/hkbooedgcdmlhjgbljkgmdmfggklkmji)

## 動的ロードを使わない WASI

dynamic WASI ロードが不要な場合は、pnpm の `supportedArchitectures` で `wasm32` を有効にすることで、対応する WASI パッケージを自動的にインストールできます。

```json
{
  "pnpm": {
    "supportedArchitectures": {
      "cpu": ["current", "wasm32"]
    }
  }
}
```

この方法では、フレームワークの事前バンドルや tree-shaking によって `@open-spaced-repetition/binding` と WASM アセットが落とされないように注意してください。

たとえば:

- Next.js では `@open-spaced-repetition/binding` を `serverExternalPackages` に追加する
- Vite では `@open-spaced-repetition/binding` を `optimizeDeps.exclude` に追加する

```ts
// vite.config.ts
import { defineConfig } from 'vite'

export default defineConfig({
  optimizeDeps: {
    exclude: ['@open-spaced-repetition/binding'],
  },
})
```

## 注意点

- **デフォルトの WASI 経路は edge runtime をサポートしていません。**
- ブラウザで使う場合は、WASM と worker を明示的にバンドルすることを推奨します。
- ブラウザでは `Cross-Origin-Opener-Policy: same-origin` と `Cross-Origin-Embedder-Policy: require-corp` を設定し、worker と WASM の読み込みで cross-origin isolation の問題が起きないようにしてください。
- 上記の Vite 例では `@open-spaced-repetition/binding-wasm32-wasi` を明示的にインストールする必要があります。
- dynamic ロードではなく pnpm `supportedArchitectures` を使う場合は、必要に応じて `@open-spaced-repetition/binding` をフレームワーク最適化から除外し、WASM アセットが落ちないようにしてください。
- スケジューリングだけが必要な場合は [`ts-fsrs`](https://www.npmjs.com/package/ts-fsrs) を使ってください。

## 例

- 学習スクリプト：[packages/binding-test/src/examples/simple.ts](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/binding-test/src/examples/simple.ts)
- Next.js 学習例：[examples/nextjs](https://github.com/open-spaced-repetition/ts-fsrs/tree/main/examples/nextjs)

## ドキュメント

- リポジトリ概要：[github.com/open-spaced-repetition/ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs#readme)
- スケジューラーパッケージ：[`ts-fsrs`](https://www.npmjs.com/package/ts-fsrs)
- 貢献ガイド：[CONTRIBUTING.md](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/CONTRIBUTING.md)
