---
"@open-spaced-repetition/srs-kit": patch
---

fix: emit valid declarations for functions that return cores or cards generic over a chrono, middleware, or scheduler env (TS2304, TS2344, TS2536), except that returning the result of `review()` or `forward()`, or a card from it, without an explicit return type can fail with TS2590 when `skipLibCheck` is off. `newCard()`, `forget()`, and `rollback()` keep every variant of a union card.
