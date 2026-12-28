---
"@open-spaced-repetition/srs-kit": patch
---

fix: functions generic over a model must now pass an argument to `newCard`, such as `newCard({})`. In functions generic over a model or scheduler env, some card, revlog, and grade types are now known only to the caller.
