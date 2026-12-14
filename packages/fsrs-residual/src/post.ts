import { defineMiddleware } from '@open-spaced-repetition/srs-kit'
import * as z from 'zod/mini'
import * as history from './history.js'
import { schemaOf } from './schema.js'
import { predictMargin, xgboostModelSchema } from './xgboost.js'

/** Column order of srs-benchmark's FSRS-XGBoost booster (`FEATURE_NAMES`). */
export const RESIDUAL_FEATURE_NAMES = Object.freeze([
  'fsrs_logit_p',
  'fsrs_p',
  'fsrs_s_long_log',
  'fsrs_s_short_log',
  'fsrs_s_ratio_log',
  'fsrs_d',
  'fsrs_r1',
  'fsrs_r2',
  'fsrs_r_gap',
  'fsrs_logit_vs_default',
  'log_delta_t',
  'is_same_day',
  'log_t_over_s_long',
  'log_t_over_s_short',
  'log_t_over_prev_t',
  'log_t_over_mean_t',
  'log_t_over_max_t',
  'subday_vs_day_gap',
  'log_rep_count',
  'log_non_sameday_reps',
  'log_lapses',
  'log_total_fails',
  'card_hist_recall_rate',
  'card_mean_rating',
  'last_raw_rating',
  'first_hist_rating',
  'consec_passes_log',
  'log_time_since_last_fail',
  'log_nth_today',
  'log_user_day_gap',
  'log_card_age',
  'user_ewma_recall_20',
  'user_ewma_recall_200',
  'user_mode_ewma_recall_50',
  'user_ewma_fsrs_err_50',
  'user_mode_ewma_fsrs_err_100',
] as const)

/** Optional history columns in booster order. */
export const RESIDUAL_HISTORY_NAMES = Object.freeze([
  'prev_card_state',
  'log1p_prev_card_duration_ms',
] as const)
export type ResidualHistoryName = (typeof RESIDUAL_HISTORY_NAMES)[number]

const alphaSchema = z.number().check(z.nonnegative())

const settings = z.object({
  /** The JSON of XGBoost `save_model('x.json')` over 36 to 38 known columns. */
  model: xgboostModelSchema,
  /** Shrinkage of the booster margin; 0 turns the correction off. */
  alpha: alphaSchema,
  /** Boosting rounds to use, `iteration_range=(0, bestTrees)`; default all. */
  bestTrees: z.optional(z.int().check(z.positive())),
})
export type ResidualConfigInput = Readonly<z.input<typeof settings>>

export const residualConfigSchema = z.pipe(
  settings,
  schemaOf((config: z.output<typeof settings>) => {
    const { featureNames, numFeatures, roots } = config.model
    const { bestTrees = roots.length } = config
    const known = [...RESIDUAL_FEATURE_NAMES, ...RESIDUAL_HISTORY_NAMES]
    // Without names the column count tells the layout, unless it is 37.
    const names = featureNames ?? known.slice(0, numFeatures)
    if (!featureNames && numFeatures === 37)
      return 'Expected feature_names naming the history column of a 37-column booster'
    const extra = RESIDUAL_HISTORY_NAMES.filter((name) => names.includes(name))
    const expected = [...RESIDUAL_FEATURE_NAMES, ...extra]
    const matches = JSON.stringify(names) === JSON.stringify(expected)
    if (!matches || numFeatures !== expected.length)
      return 'Expected a booster over the 36 residual features, then prev_card_state and/or log1p_prev_card_duration_ms'
    if (bestTrees > roots.length)
      return 'Expected residual bestTrees within the booster'
    return { ...config, bestTrees, historyColumns: extra }
  })
)
export type ResidualBooster = Readonly<z.output<typeof residualConfigSchema>>

export const clipProbability = (p: number): number =>
  Math.min(Math.max(p, 1e-6), 1 - 1e-6)

export function logit(p: number): number {
  const q = clipProbability(p)
  return Math.log(q / (1 - q))
}

export const sigmoid = (x: number): number =>
  x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x))

const logDays = (days: number): number => Math.log(days + 1e-5)

/** A scored review of `card`, the `nthToday`-th of `day`, after `t` days. */
type FeatureInput = readonly [
  card: history.CardHistory,
  user: Readonly<history.UserHistory>,
  t: number,
  nthToday: number,
  day: number,
  fsrs: history.FSRS7,
  days?: number, // whole (study) days elapsed; those of `t` by default
]

function computeFeatures(input: FeatureInput, columns: readonly number[]) {
  const [card, user, t, nthToday, day, fsrs] = input
  const { memoryState, defaultMemoryState, reps } = card
  if (!memoryState || !defaultMemoryState)
    throw new Error('Residual features need a card with a counted review')
  const elapsed = Math.max(t, 0)
  const days = input[6] ?? Math.floor(elapsed)
  const sameDay = days === 0
  const { retrievability: p, fast, slow } = fsrs.curve(elapsed, memoryState)
  const byDefault = history.defaultFSRS7.curve(elapsed, defaultMemoryState)
  const logitP = logit(p)
  const logSlow = logDays(Math.max(memoryState.stability, 0))
  const logFast = logDays(Math.max(memoryState.stabilityFast, 0))
  const logT = logDays(elapsed)
  const features: Float64Array = new Float64Array([
    logitP,
    p,
    logSlow,
    logFast,
    logFast - logSlow,
    memoryState.difficulty,
    fast,
    slow,
    fast - slow,
    logitP - logit(byDefault.retrievability),
    logT,
    sameDay ? 1 : 0,
    logT - logSlow,
    logT - logFast,
    logT - logDays(card.prevT),
    logT - logDays(card.sumT / Math.max(reps - 1, 1)),
    logT - logDays(card.maxT),
    logT - logDays(days),
    Math.log(reps),
    Math.log(Math.max(card.nonSameDayReps + (days > 0 ? 1 : 0), 1)),
    Math.log1p(card.lapses),
    Math.log1p(card.fails),
    (card.passes + 1) / (reps + 2),
    card.sumRatings / reps,
    card.lastRating,
    card.firstRating,
    Math.log1p(card.consecPasses),
    logDays(card.tSinceFail + elapsed),
    Math.log(Math.max(nthToday, 1)),
    Math.log1p(Math.max(day - (user.lastScoredDay ?? day), 0)),
    logDays(card.sumT + elapsed),
    user.recall20,
    user.recall200,
    sameDay ? user.recall50SameDay : user.recall50LongTerm,
    user.err50,
    sameDay ? user.err100SameDay : user.err100LongTerm,
    ...columns,
  ])
  return { features, p }
}

/** The 36 features (`FSRS7XGBoostScheduler.features`), unrounded. */
export const residualFeatures = (...input: FeatureInput) =>
  computeFeatures(input, [])

/** One booster call. Unknown history columns are NaN, missing to XGBoost. */
export function evaluate(
  { model, alpha, bestTrees, historyColumns }: ResidualBooster,
  { state, duration }: history.ResidualAnswer,
  review: FeatureInput
) {
  const answer = {
    prev_card_state: state ?? Number.NaN,
    log1p_prev_card_duration_ms: Math.log1p(duration ?? Number.NaN),
  }
  const columns = historyColumns.map((name) => answer[name])
  const { features, p: baseP } = computeFeatures(review, columns)
  const baseLogit = Math.fround(logit(baseP))
  const margin = predictMargin(model, features, baseLogit, bestTrees)
  const deltaLogit = alpha * (margin - baseLogit)
  return { features, baseP, baseLogit, deltaLogit }
}

/** Bind a parsed booster once and resolve its shrinkage per scheduler. */
export function createResidualMiddleware(booster: ResidualBooster) {
  return defineMiddleware({
    name: Symbol('fsrs-residual'),
    schema: {
      config: z.pipe(
        z.object({ alpha: z.optional(alphaSchema) }),
        z.transform(({ alpha = booster.alpha }) => ({
          residualBooster: Object.freeze({ ...booster, alpha }),
        }))
      ),
    },
  })
}
