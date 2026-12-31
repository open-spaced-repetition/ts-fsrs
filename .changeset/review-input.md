---
'@open-spaced-repetition/srs-kit': minor
'ts-fsrs': minor
---

feat: models and middleware can declare `schema.reviewInput` to accept per-review fields such as `history`.

Three patterns in generic functions no longer compile:

- Annotating a result as `ReturnType<typeof core.review>` (also `preview`, `forward`, or `nextInterval`): let TypeScript infer the type.
- Building `history` for `core.forward`, `Reschedule.reschedule`, or `Reschedule.replay` when the middleware is a type parameter: do it in a function generic over `Env` that takes `core: SchedulerCore<Env>`, and call it with a concrete core.
- Forwarding `...args: Parameters<typeof core.review>`: take `input: Parameters<typeof core.review>[0]` instead.
