---
"@open-spaced-repetition/binding": patch
---

fix: bump `@napi-rs/wasm-runtime` to 1.2.7 so npm installs a single `@emnapi/core`, fixing `this.bridge.setLastError is not a function` when loading `@open-spaced-repetition/binding-wasm32-wasip1`.
