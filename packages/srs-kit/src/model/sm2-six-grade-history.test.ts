import { defineSchema, isFiniteNumber, isObject } from '@/schema/index.js'
import type { ModelReviewInput, ModelStepInput } from './model.js'
import { defineModel } from './model.js'
import {
  type SM2SixGrade,
  SM2SixGradeModel,
  sm2SixGradeScale,
} from './sm2-six-grade.test.js'

/** A prior review of the same user, supplied by the application. */
export interface ReviewHistoryEntry {
  readonly rating: number
  readonly elapsedDays: number
}

export type ReviewHistory = readonly ReviewHistoryEntry[]

export interface HistoryReviewInput {
  readonly history: ReviewHistory
}

function isHistoryEntry(value: unknown): value is ReviewHistoryEntry {
  return (
    isObject(value) &&
    isFiniteNumber(value.rating) &&
    isFiniteNumber(value.elapsedDays)
  )
}

/** Picks `history` from a review, preview or interval input. */
export const historyReviewInputSchema = defineSchema<HistoryReviewInput>(
  (value) => {
    const history = isObject(value) ? value.history : undefined
    if (!Array.isArray(history) || !history.every(isHistoryEntry)) {
      return { issues: [{ message: 'Expected review history' }] }
    }
    return { value: { history } }
  }
)

export type SM2SixGradeHistoryStepInput = ModelStepInput<
  ReturnType<ReturnType<typeof SM2SixGradeModel.create>['step']>,
  SM2SixGrade
> &
  ModelReviewInput<HistoryReviewInput>

/** Ease factor lost per lapse (rating below 3) in the review history. */
export const HISTORY_LAPSE_PENALTY = 0.1

/**
 * SM-2 with six grades whose `step` also reads the user's review history: each
 * past lapse lowers the new ease factor.
 */
export function createSM2SixGradeHistoryModel(
  onStep?: (input: SM2SixGradeHistoryStepInput) => void
) {
  return defineModel({
    name: 'sm2-six-grade-history',
    ratings: sm2SixGradeScale,
    schema: {
      config: SM2SixGradeModel.schema.config,
      memoryState: SM2SixGradeModel.schema.memoryState,
      reviewInput: historyReviewInputSchema,
    },
    defaultValue: SM2SixGradeModel.defaultValue,
    create(ctx) {
      const core = SM2SixGradeModel.create(ctx)
      const step = (input: SM2SixGradeHistoryStepInput) => {
        onStep?.(input)
        const state = core.step(input)
        const lapses = input.reviewInput.history.filter(
          (entry) => entry.rating < 3
        ).length
        return {
          ...state,
          easeFactor: Math.max(
            1.3,
            state.easeFactor - HISTORY_LAPSE_PENALTY * lapses
          ),
        }
      }
      return {
        ...core,
        step,
        forward({ history, initialState }) {
          const states: ReturnType<typeof step>[] = []
          let memoryState = initialState ?? null
          for (const review of history) {
            memoryState = step({
              memoryState,
              rating: review.rating,
              elapsedDays: review.deltaT,
              reviewInput: review.reviewInput,
            })
            states.push(memoryState)
          }
          return states
        },
      }
    },
  })
}

export const SM2SixGradeHistoryModel = createSM2SixGradeHistoryModel()
