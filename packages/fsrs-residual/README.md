# @open-spaced-repetition/fsrs-residual

Estimate a reviewed card’s probability of recall at a particular time. A caller-supplied XGBoost model adjusts the FSRS-7 log-odds of recall using card history and recent reviews across the user's cards.

## Predict and rank

Replay a card’s ordered revlogs once, then reuse its snapshot until its history changes. Use the same FSRS-7 algorithm and study-day convention for replay and prediction.

```ts
import {
  predictNow,
  rankQueue,
  rebuildSessionState,
  replayCard,
  residualConfigSchema,
} from '@open-spaced-repetition/fsrs-residual'

// model is your own XGBoost model JSON. Parse once and reuse the booster.
const booster = residualConfigSchema.parse({ model, alpha: 1 })
const session = rebuildSessionState(userRevlogs, fsrs)
const snapshot = replayCard(cardRevlogs, fsrs)
if (snapshot) {
  const now = new Date()
  const { calibratedP } = predictNow({ snapshot, now, session, fsrs, booster })
  const ranked = rankQueue([{ card, snapshot }], {
    now,
    session,
    fsrs,
    booster,
  })
}
```

Supply chronologically ordered user revlogs with consistent card IDs. Skip new and forgotten cards. Refresh the snapshot after a review or rollback. By default, queues sort by lowest calibrated recall first. Use target-retention mode to rank by distance to a desired probability, or supply a pull threshold to filter candidates.

## Per-scheduler alpha

Register the parsed booster once on an FSRS-7 scheduler definition. Each `create` accepts a finite, non-negative `config.alpha`. Omitting it keeps the booster's alpha. Zero disables the correction.

```ts
import { createResidualMiddleware } from '@open-spaced-repetition/fsrs-residual'

const definition = scheduler.use(createResidualMiddleware(booster))
const core = definition.create({ config: { ...config, alpha: 0.5 } })
const options = {
  now: new Date(),
  session,
  fsrs: core.model.algorithm,
  booster: core.config.residualBooster,
}
if (snapshot) {
  const prediction = predictNow({ ...options, snapshot })
  const ranked = rankQueue([{ card, snapshot }], options)
}
```

The middleware supplies configuration only. Scheduling intervals are unchanged.

## Session state

Keep one immutable `ResidualSessionState` per user. Initialize it with `createSessionState()` or reconstruct it with `rebuildSessionState()`. Score against the state immediately before the answer. Then call `applySessionReview()` and store its `nextState`. The returned `undoSnapshot` restores the previous state.

## Why predict at review time?

Let `p` be the FSRS-7 prior at the actual elapsed time and `C(p) = clip(p, 1e-6, 1 - 1e-6)`. Compute `b = float32(logit(C(p)))` and evaluate the trees on the current feature vector with explicit `base_margin = b`. The resulting raw margin `m` already includes this base. The model's `base_score` makes no additional contribution. The correction is `delta(x) = m - b`, and calibrated recall is `C(sigmoid(b + alpha * delta(x)))`. Setting `alpha = 0` returns the clipped, rounded prior.

Cross-card recall and error averages can change after scheduling. Scoring immediately before the answer eliminates the staleness caused by freezing these features at scheduling time when history, clock and study-day boundaries match training. Manual-event filtering, single-weight replay versus stitched out-of-fold priors, default versus individually trained weights, and missing durations can still change deployment inputs.

Prediction and ranking use a forward pass at the supplied time. Because neither operation inverts a target retention into an interval, the interval-inversion error source does not exist. Predictive accuracy and ranking quality still depend on the model and inputs.

## Research benchmark

The package ships only the inference and ranking engine. Callers supply their own booster JSON. The table reports five-fold walk-forward `srs-benchmark` results across 10,000 users and 519,296,315 out-of-fold reviews, formatted as `mean ± 99% BCa bootstrap CI` (matching `srs-benchmark/evaluate.py`, `random_state=42`). Global tree training used 300 anchor users, leaving 9,700 users unseen during global training. Each depth used a separate 250-tree, 38-feature model per fold and per-user trained FSRS-7 priors. Metrics weight users equally, with AUC computed over the 9,959 common users for whom it was defined.

| Fold models                   | `alpha` | LogLoss ↓       | smECE ↓           | AUC ↑           | RMSE ↓          | RMSE(bins) ↓      |
| ----------------------------- | :-----: | --------------- | ----------------- | --------------- | --------------- | ----------------- |
| `FSRS-7 Trained` (prior only) |   `0`   | 0.3178 ± 0.0040 | 0.02042 ± 0.00037 | 0.7522 ± 0.0018 | 0.2948 ± 0.0026 | 0.05715 ± 0.00081 |
| Depth 4                       |  `1.0`  | 0.2915 ± 0.0038 | 0.01133 ± 0.00016 | 0.8051 ± 0.0017 | 0.2825 ± 0.0026 | 0.03993 ± 0.00050 |
| Depth 6                       |  `1.0`  | 0.2900 ± 0.0038 | 0.01147 ± 0.00016 | 0.8078 ± 0.0017 | 0.2818 ± 0.0026 | 0.03890 ± 0.00049 |

With walk-forward anchor-selected `alpha` multipliers (relative to `alpha = 1.0`, paired user-bootstrap 95% CI):

- **Depth 4** (`1/1.1/1.1/1.05/1.05`): LogLoss `0.291381` (`-0.000134`, `[-0.000147, -0.000123]`), smECE `0.011282` (`-0.000045`, `[-0.000061, -0.000029]`), AUC `0.805181`, RMSE `0.282455`, RMSE(bins) `0.039683`.
- **Depth 6** (`1/1.1/1.05/1.025/1.025`): LogLoss `0.289947` (`-0.000063`, `[-0.000072, -0.000055]`), smECE `0.011452` (`-0.000015`, `[-0.000028, -0.000003]`), AUC `0.807760`, RMSE `0.281736`, RMSE(bins) `0.038758` (lower LogLoss than Depth 4, higher smECE `0.011452` vs `0.011282`).

### Scheduling-time evaluation

Evaluations of fixed-interval scheduling explain why this package predicts at review time instead of modifying `nextInterval()`:

- **Non-monotonicity when $t$ enters the trees**: on the 250-tree, 38-feature depth-4 booster, base FSRS-7 recall can decrease (e.g., day 126 to 127: `0.805592 → 0.805135`) while the calibrated curve rises (`0.795000 → 0.798310`, with 8 upward steps over 365 days). Across 40 unseen users (6,400 events, DR `0.90`), single-step frozen inversion at $I_0$ has continuous MAE `1.346 pp` (`1.926 pp` at 500 trees), and one-step refinement ($I_0 \to I_1$) reduces it to `0.560 pp` (`0.918 pp` at 500 trees), still without per-event monotonicity guarantees.
- **Freezing review-time boosters degrades below FSRS-7**: across 40 stratified unseen users (`1,969,430` out-of-fold reviews), `72.39%` of five-fold split gain comes from cross-card EWMAs updated between scheduling and the next review. Freezing those post-schedule stream features degrades user-equal LogLoss by `+0.021650`, and freezing the review-time 38-feature booster for scheduling yields `0.328943` versus `0.326183` for pure per-user-trained FSRS-7 (`+0.002760`).
- **Retraining strictly on scheduling-time features**: on full-10k (10,000 users, 519,296,315 reviews, 13 features frozen at the previous review on the same card, depth 4, ≤250 trees, per-fold selected `alpha`, keeping $t$ out of the trees), a fixed offset (`m + alpha * b`) reaches LogLoss `0.314869` / smECE `0.019645` / AUC `0.759559`, and a monotone link (`alpha * b + exp(alpha * a) * m`) reaches LogLoss `0.314147` / smECE `0.019457` / AUC `0.760857` (retaining `~14%` of the review-time gain over `FSRS-7 Trained` `0.3178`). Across `1,599,855` sampled states, `0%` are unreachable at DR `0.90`, and actual recall in the `[0.89, 0.91)` window is `0.9009` (offset) and `0.9039` (monotone link).

## Training and exporting models

Training and evaluation code is available at [`ishiko732/srs-benchmark` (`feat/fsrs7-xgboost`)](https://github.com/ishiko732/srs-benchmark/tree/feat/fsrs7-xgboost).

Train global 38-feature FSRS-7 residual boosters (saves `global_boosters_meta.json` and `fold_0.ubj`–`fold_4.ubj` into `--xgboost_boosters`):

```bash
# Depth 6 (default max depth, wider validation alpha upper bound)
python script.py --algo FSRS-7 --short --secs --recency \
  --xgboost global --xgboost_max_depth 6 --xgboost_alpha_max 1.5 \
  --xgboost_boosters ./boosters-depth6 --data <DATA_ROOT>

# Depth 4 (lightweight)
python script.py --algo FSRS-7 --short --secs --recency \
  --xgboost global --xgboost_max_depth 4 --xgboost_alpha_max 1.5 \
  --xgboost_boosters ./boosters-depth4 --data <DATA_ROOT>
```

Export a trained `.ubj` fold booster (for example, `fold_4.ubj`) to JSON for `residualConfigSchema.parse({ model, alpha })`:

```bash
python -c "import xgboost as xgb; b = xgb.Booster(); b.load_model('./boosters-depth6/fold_4.ubj'); b.save_model('depth-6.json')"
python -c "import xgboost as xgb; b = xgb.Booster(); b.load_model('./boosters-depth4/fold_4.ubj'); b.save_model('depth-4.json')"
```
