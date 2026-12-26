---
'@open-spaced-repetition/srs-kit': minor
'ts-fsrs': minor
---

feat: support reviews without scheduling the next interval. A Chrono defined with `timeBasis: 'reviewed'` stores review times instead of due times, so `review` solves no interval and writes no `dueAt`; a scheduler using it rejects interval middleware with the new `SRSOperationError`.
