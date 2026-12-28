---
'@open-spaced-repetition/srs-kit': minor
'ts-fsrs': minor
---

feat: models and middleware can declare `schema.reviewInput` to accept per-review fields such as `history`.

Two patterns in generic functions no longer compile:

- Assigning a result to `ReturnType<typeof core.review>` when the env, model, or middleware is a type parameter. Let TypeScript infer the type, or use `ScheduleResult<Env['card']['output'], Env['revlog']['output']>`.
- Building `history` items for `core.forward`, `Reschedule.reschedule`, or `Reschedule.replay` when the middleware is a type parameter. Do it in a function generic over the core's env instead: `<Env extends BlankSchedulerCoreEnv>(core: SchedulerCore<Env>) => core.forward({ history })`.
