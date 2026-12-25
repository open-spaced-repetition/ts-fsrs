---
"@open-spaced-repetition/srs-kit": patch
"ts-fsrs": patch
---

fix: export `GradedPreviewResult`, the `core.preview(...)` result for non-default grades, so libraries can emit declarations for previews without TS4023.
