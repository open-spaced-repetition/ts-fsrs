---
'@open-spaced-repetition/srs-kit': minor
'ts-fsrs': minor
---

feat: models and middleware can declare `schema.reviewInput` to read extra fields, such as `history`, next to the card and grade of `review`, `preview` and `nextInterval` inputs and of each forward history item. The fields are validated once per call, read-only, never stored on the card or revlog, and cannot shadow core keys; models receive their own fields in `step` and `forward` as `reviewInput`, and each middleware handler reads its own schema's fields on `ctx.input`. `Reschedule.reschedule` passes each review's fields through; `replay` reads only the model's fields.
