---
'@open-spaced-repetition/srs-kit': minor
'ts-fsrs': minor
---

feat: make `nextInterval` optional for models used with a `timeBasis: 'reviewed'` Chrono. Generic functions that pass a type-parameter core to `defineModel` must now annotate `create` with the constraint type, such as `<T extends Core>(core: T) => defineModel({ ..., create: (): Core => core })`.
