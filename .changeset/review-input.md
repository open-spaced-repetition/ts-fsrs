---
'@open-spaced-repetition/srs-kit': minor
'ts-fsrs': minor
---

feat: models and middleware can declare `schema.reviewInput` to accept per-review fields such as `history`.

Three patterns in generic functions no longer compile:

- Assigning a result to `ReturnType<typeof core.review>`, or that of `preview`, `forward`, or `nextInterval`, when the env, model, or middleware is a type parameter. Let TypeScript infer the type; for `review`, `ScheduleResult<Env['card']['output'], Env['revlog']['output']>` also works.
- Building `history` items for `core.forward`, `Reschedule.reschedule`, or `Reschedule.replay` when the middleware is a type parameter. Do it in a function generic over the core's env, and call that function with a concrete core: `<Env extends BlankSchedulerCoreEnv>(core: SchedulerCore<Env>) => core.forward({ history })`.
- Forwarding `...args: Parameters<typeof core.review>` when the env, model, or middleware is a type parameter. Take `input: Parameters<typeof core.review>[0]` and call `core.review(input)`.

Generic wrappers that pass only `card` and `grade` still compile, but throw a validation error at runtime if the core requires other fields. Type their input as `Parameters<typeof core.review>[0]` to catch this at the call.
