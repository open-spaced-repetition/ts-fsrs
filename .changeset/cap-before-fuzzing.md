---
"ts-fsrs": patch
---

fix: apply the maximum interval before fuzzing, so fuzzed intervals stay near the maximum, and cap graduating intervals in the legacy scheduler when fuzzing is disabled.
