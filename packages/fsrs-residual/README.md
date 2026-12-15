# @open-spaced-repetition/fsrs-residual

Estimate a reviewed card’s probability of recall at a particular time. A caller-supplied XGBoost model adjusts the FSRS-7 log-odds of recall using card history and recent reviews across the user's cards.

## Predict and rank

The published npm package ships only the inference and ranking engine, with no bundled weights. Supply your own XGBoost booster JSON or [export a pretrained fold](#training-and-exporting-models) from the five-fold `.ubj` weights.

Replay a card’s ordered revlogs once, then reuse its snapshot until its history changes. Use the same FSRS-7 algorithm and study-day convention for replay and prediction.

```ts
import {
  predictNow,
  rankQueue,
  rebuildSessionState,
  replayCard,
  residualConfigSchema,
} from '@open-spaced-repetition/fsrs-residual'

// Parse the supplied XGBoost JSON once and reuse the booster.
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

Register the parsed booster once on an FSRS-7 scheduler definition. Each `create` accepts a finite, non-negative `config.alpha`. Omitting it keeps the booster's alpha.

```ts
import { createResidualMiddleware } from '@open-spaced-repetition/fsrs-residual'

const definition = scheduler.use(createResidualMiddleware(booster))
const core = definition.create({ config: { ...config, alpha: 1.25 } })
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

### Choosing `alpha`

For **FSRS-7 Trained**, use **`alpha = 1.1`** for both recall prediction and queue ranking. Set `alpha = 0` to disable the residual correction and use the prior alone.

The 10k replay used the exported Depth 6 `fold_4` models and 9,394 unseen users. After cleaning, we evaluated the final split of `TimeSeriesSplit(5)` (about 16.67% of reviews). We replayed history and predicted recall using actual elapsed seconds. Without absolute timestamps, we estimated the first interval in each window from the day difference.

| Prior          | `alpha` | LogLoss ↓ | RMSE ↓ | AUC ↑  | Cross-day LogLoss ↓ | 20-card P@5 ↑ |
| -------------- | ------- | --------- | ------ | ------ | ------------------- | ------------- |
| FSRS-7 Trained | `1.1`   | 0.2900    | 0.2770 | 0.7870 | 0.3152              | 24.006%       |
| FSRS-7 Default | `1.25`  | 0.2957    | 0.2796 | 0.7770 | 0.3210              | 23.623%       |
| FSRS-6 Trained | `1.025` | 0.2961    | 0.2798 | 0.7775 | 0.3221              | 23.685%       |
| FSRS-6 Default | `1.025` | 0.2987    | 0.2811 | 0.7729 | 0.3249              | 23.542%       |

The table shows the lowest all-review LogLoss for each prior. P@5 measures the share of `Again` cards among the first five ranked cards.

- **FSRS-7 Trained** at `1.1` reduced LogLoss from 0.3220 at `0` to 0.2900 (paired difference −0.0320, 95% CI [−0.0330, −0.0309]). P@5 rose by 0.522 percentage points (pp) in 20-card queues (95% CI [+0.501, +0.543] pp) and reached 20.308% in 10-card queues. Raising `alpha` to `1.25` worsened LogLoss and added only 0.0017 pp to 20-card P@5 (95% CI includes zero). AUC peaked at 0.7873 with `alpha = 1.0`.
- **FSRS-7 Default** (unfitted) predicted best at `1.25`. For ranking alone, `1.5` gave the highest P@5 in both 20-card (23.667%) and 10-card (20.142%) queues.
- **FSRS-6** predicted best at `1.025` for both Default (LogLoss 0.4859 → 0.2987) and Trained (0.3820 → 0.2961). Trained ranked slightly better at `1.1` (P@5 of 23.703% for 20 cards and 20.173% for 10). **Do not use the FSRS-7 Default ranking value of `1.5` for FSRS-6.** Prediction quality drops rapidly at `alpha >= 1.25`.

## Session state

For each user, persist only the 10-field `ResidualSessionState` JSON (< 300 B) for cross-card features. Start with `createSessionState()` and let it warm up over 50–200 reviews, or call `rebuildSessionState()` once on a recent window of reviews.

Score against the immutable state immediately before the answer. After each review, call `applySessionReview()` in O(1) time and store its `nextState` so predictions need no full user revlog reload. The returned `undoSnapshot` restores the previous state.

## Why predict at review time?

Let `p` be the FSRS-7 prior at the actual elapsed time and `C(p) = clip(p, 1e-6, 1 - 1e-6)`. Compute `b = float32(logit(C(p)))` and evaluate the trees on the current feature vector with explicit `base_margin = b`. The resulting raw margin `m` already includes this base. The model's `base_score` makes no additional contribution. The correction is `delta(x) = m - b`, and calibrated recall is `C(sigmoid(b + alpha * delta(x)))`. Setting `alpha = 0` returns the clipped, rounded prior.

Cross-card recall and error averages can change after scheduling. Scoring immediately before the answer eliminates the staleness caused by freezing these features at scheduling time when history, clock and study-day boundaries match training. Manual-event filtering, single-weight replay versus stitched out-of-fold priors, default versus individually trained weights, and missing durations can still change deployment inputs.

Prediction and ranking use a forward pass at the supplied time. Because neither operation inverts a target retention into an interval, the interval-inversion error source does not exist. Predictive accuracy and ranking quality still depend on the model and inputs.

## Research benchmark

The five-fold walk-forward benchmark covers 10,000 users and 519,296,315 out-of-fold reviews. Both versions use per-user trained priors and weight users equally. Each FSRS-7 depth uses a separate 250-tree, 38-feature model per fold trained on 300 anchor users, leaving 9,700 unseen users. FSRS-7 results show the mean ± 99% BCa bootstrap interval (`random_state=42`), with AUC computed over the 9,959 common users for whom it was defined. FSRS-6 results show means under the same protocol.

| Fold models      | `alpha` | LogLoss ↓       | RMSE ↓          | AUC ↑           | RMSE(bins) ↓      |
| ---------------- | :-----: | --------------- | --------------- | --------------- | ----------------- |
| FSRS-7 Trained   |   `0`   | 0.3178 ± 0.0040 | 0.2948 ± 0.0026 | 0.7522 ± 0.0018 | 0.05715 ± 0.00081 |
| FSRS-7 + Depth 4 |  `1.0`  | 0.2915 ± 0.0038 | 0.2825 ± 0.0026 | 0.8051 ± 0.0017 | 0.03993 ± 0.00050 |
| FSRS-7 + Depth 6 |  `1.0`  | 0.2900 ± 0.0038 | 0.2818 ± 0.0026 | 0.8078 ± 0.0017 | 0.03890 ± 0.00049 |
| FSRS-6 Trained   |   `0`   | 0.3826          | 0.3132          | 0.6845          | 0.0966            |
| FSRS-6 + Depth 4 | `≤ 1.5` | 0.2984          | 0.2858          | 0.7936          | 0.0474            |
| FSRS-6 + Depth 6 | `≤ 1.5` | 0.2953          | 0.2843          | 0.7994          | 0.0449            |

FSRS-6 selected `alpha ≤ 1.5` separately for each fold. The same direction of improvement held for the 9,408 users outside both anchor sets.

For FSRS-7, selecting `alpha` on anchor users per fold gave the following results. LogLoss changes are relative to `alpha = 1.0` with paired user-bootstrap 95% confidence intervals.

- **Depth 4** (`1/1.1/1.1/1.05/1.05`) achieved LogLoss `0.291381` (`-0.000134`, `[-0.000147, -0.000123]`), RMSE `0.282455`, AUC `0.805181`, RMSE(bins) `0.039683`.
- **Depth 6** (`1/1.1/1.05/1.025/1.025`) achieved LogLoss `0.289947` (`-0.000063`, `[-0.000072, -0.000055]`), RMSE `0.281736`, AUC `0.807760`, RMSE(bins) `0.038758`.

### Scheduling-time evaluation

Evaluations of fixed-interval scheduling explain why this package predicts at review time instead of modifying `nextInterval()`:

- **Non-monotonicity when $t$ enters the trees**: on the 250-tree, 38-feature depth-4 booster, base FSRS-7 recall can decrease (e.g., day 126 to 127: `0.805592 → 0.805135`) while the calibrated curve rises (`0.795000 → 0.798310`, with 8 upward steps over 365 days). Across 40 unseen users (6,400 events, DR `0.90`), single-step frozen inversion at $I_0$ has continuous MAE `1.346 pp` (`1.926 pp` at 500 trees), and one-step refinement ($I_0 \to I_1$) reduces it to `0.560 pp` (`0.918 pp` at 500 trees), still without per-event monotonicity guarantees.
- **Freezing review-time boosters degrades below FSRS-7**: across 40 stratified unseen users (`1,969,430` out-of-fold reviews), `72.39%` of five-fold split gain comes from cross-card EWMAs updated between scheduling and the next review. Freezing those post-schedule stream features degrades user-equal LogLoss by `+0.021650`, and freezing the review-time 38-feature booster for scheduling yields `0.328943` versus `0.326183` for pure per-user-trained FSRS-7 (`+0.002760`).
- **Retraining strictly on scheduling-time features**: on full-10k (10,000 users, 519,296,315 reviews, 13 features frozen at the previous review on the same card, depth 4, ≤250 trees, per-fold selected `alpha`, keeping $t$ out of the trees), a fixed offset (`m + alpha * b`) reaches LogLoss `0.314869` / AUC `0.759559`, and a monotone link (`alpha * b + exp(alpha * a) * m`) reaches LogLoss `0.314147` / AUC `0.760857` (retaining `~14%` of the review-time gain over `FSRS-7 Trained` `0.3178`). Across `1,599,855` sampled states, `0%` are unreachable at DR `0.90`, and actual recall in the `[0.89, 0.91)` window is `0.9009` (offset) and `0.9039` (monotone link).

## Training and exporting models

Training and evaluation code is available at [`ishiko732/srs-benchmark` (`feat/fsrs7-xgboost`)](https://github.com/ishiko732/srs-benchmark/tree/feat/fsrs7-xgboost).

At commit [`353628e`](https://github.com/ishiko732/srs-benchmark/tree/353628ed5f363bd36e5f4272c306b546fdd3f269), [`models/xgboost/`](https://github.com/ishiko732/srs-benchmark/tree/353628ed5f363bd36e5f4272c306b546fdd3f269/models/xgboost) contains pretrained weights for FSRS-7 depths 3–8 and FSRS-6 depths 4 and 6. Each depth includes `fold_0.ubj`–`fold_4.ubj` and a sanitized `meta.json`. The repository also includes 10k benchmark results (`result/*.jsonl`) and plots.

> **Licensing risk.** This package’s MIT license does not cover pretrained `.ubj` weights from `srs-benchmark` or their `.json` exports. These weights derive from upstream review datasets. Verify the applicable dataset and model licenses before redistributing the weights or using them in production or commercially, or train boosters on your own data.

To export a pretrained FSRS-7 fold directly, run this from the benchmark repository root.

```bash
python -c "import xgboost as xgb; b = xgb.Booster(); b.load_model('models/xgboost/fsrs-7/depth-6/fold_4.ubj'); b.save_model('depth-6.json')"
```

Alternatively, train global 38-feature FSRS-7 residual boosters (saves `global_boosters_meta.json` and `fold_0.ubj`–`fold_4.ubj` into `--xgboost_boosters`):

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
