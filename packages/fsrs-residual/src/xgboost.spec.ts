import { describe, expect, it } from 'vitest'
import { baseline36, historyBooster, UNIT } from './__fixtures__/test-utils.js'
import { RESIDUAL_FEATURE_NAMES, RESIDUAL_HISTORY_NAMES } from './post.js'
import { predictMargin, xgboostModelSchema } from './xgboost.js'

type ModelJson = {
  learner: {
    feature_names?: unknown
    gradient_booster: {
      name: string
      model: {
        gbtree_model_param?: { num_parallel_tree: string }
        trees: {
          split_type: number[]
          split_indices: number[]
          left_children: unknown
          right_children: number[]
        }[]
      }
    }
    learner_model_param: { num_target: string; num_feature: string }
  }
}

describe('XGBoost evaluator', () => {
  const handWritten = {
    learner: {
      feature_names: [],
      gradient_booster: {
        name: 'gbtree',
        model: {
          trees: [
            {
              left_children: [1, -1, 3, -1, -1],
              right_children: [2, -1, 4, -1, -1],
              split_indices: [1, 0, 1, 0, 0],
              split_conditions: [0, 0.25, 1.5, 0.125, -0.25],
              default_left: [1, 0, 0, 0, 0],
              split_type: [0, 0, 0, 0, 0],
            },
            {
              left_children: [1, -1, 3, -1, -1],
              right_children: [2, -1, 4, -1, -1],
              split_indices: [0, 0, 2, 0, 0],
              split_conditions: [0.5, 0.0625, 2, -0.0625, -0.125],
              default_left: [0, 0, 1, 0, 0],
              split_type: [0, 0, 0, 0, 0],
            },
          ],
        },
      },
      learner_model_param: { num_target: '1', num_feature: '3' },
    },
  }
  const model = xgboostModelSchema.parse(handWritten)
  const nan = Number.NaN

  it.each([
    [[0, -1, 0], 0.3125],
    [[1, 1, 3], 0],
    // Splits use fvalue < threshold, so equality goes right.
    [[0.5, 0, 2], 0],
    [[0.7, 2, nan], -0.3125],
    // Missing values follow default_left in every tree.
    [[nan, nan, nan], 0.1875],
  ])('predicts %j as %s', (x, margin) => {
    expect(predictMargin(model, x, 0)).toBe(margin)
  })

  it('adds the trees to the base margin in float32, like XGBoost', () => {
    // 1 + 2^-25 is not a float32: the base rounds before any tree is added.
    expect(predictMargin(model, [0, -1, 0], 1 + 2 ** -25)).toBe(1.3125)
    // Only the first tree.
    expect(predictMargin(model, [0, -1, 0], 0, 1)).toBe(0.25)
  })

  it('reads trees whose siblings are apart or stored right first', () => {
    const reordered = structuredClone(handWritten)
    // The first tree again, with its nodes in another order.
    reordered.learner.gradient_booster.model.trees[0] = {
      left_children: [4, 3, -1, -1, -1],
      right_children: [1, 2, -1, -1, -1],
      split_indices: [1, 1, 0, 0, 0],
      split_conditions: [0, 1.5, -0.25, 0.125, 0.25],
      default_left: [1, 0, 0, 0, 0],
      split_type: [0, 0, 0, 0, 0],
    }
    const trees = xgboostModelSchema.parse(reordered)
    for (const value of [-1, 0, 1, 1.5, 2, nan]) {
      const x = [0, value, 3]
      expect(predictMargin(trees, x, 0)).toBe(predictMargin(model, x, 0))
    }
  })

  it('accepts a compact synthetic 36-column baseline model', () => {
    const trees = xgboostModelSchema.parse(baseline36())
    expect(trees.numFeatures).toBe(36)
    expect(trees.featureNames).toEqual(RESIDUAL_FEATURE_NAMES)
    expect(predictMargin(trees, new Array(36).fill(Number.NaN), 0)).toBe(
      Math.fround(0.01)
    )
  })

  it('routes the history columns and their missing values by known splits', () => {
    const [STATE, DURATION] = RESIDUAL_HISTORY_NAMES
    const trees = xgboostModelSchema.parse(historyBooster([STATE, DURATION]))
    const nan = Number.NaN
    const row = (state: number, duration: number) => [
      ...new Array<number>(36).fill(nan),
      state,
      duration,
    ]
    // Units: states 0-3 add 1-4 and a missing state 5; a missing duration
    // adds 8, log1p(0 ms) 16, up to 7.5 (1807 ms) 24 and above 32.
    for (const [x, units] of [
      [row(0, Math.log1p(0)), 1 + 16],
      [row(1, Math.log1p(1250)), 2 + 24],
      [row(2, Math.log1p(1807)), 3 + 24],
      [row(3, Math.log1p(1808)), 4 + 32],
      [row(nan, Math.log1p(42_649_289)), 5 + 32],
      [row(2, nan), 3 + 8],
      [row(nan, nan), 5 + 8],
    ] as const) {
      expect(predictMargin(trees, x, 0)).toBe(units * UNIT)
    }
  })

  it.each([
    [
      'dart boosters',
      'only gbtree boosters are supported',
      (json: ModelJson) => {
        json.learner.gradient_booster.name = 'dart'
      },
    ],
    [
      'categorical splits',
      'categorical splits are not supported',
      (json: ModelJson) => {
        json.learner.gradient_booster.model.trees[0].split_type[0] = 1
      },
    ],
    [
      'multi-target models',
      'num_target > 1 is not supported',
      (json: ModelJson) => {
        json.learner.learner_model_param.num_target = '2'
      },
    ],
    [
      'parallel trees',
      'num_parallel_tree > 1 is not supported',
      (json: ModelJson) => {
        json.learner.gradient_booster.model.gbtree_model_param = {
          num_parallel_tree: '4',
        }
      },
    ],
    [
      'an invalid number of parallel trees',
      'num_parallel_tree > 1 is not supported',
      (json: ModelJson) => {
        json.learner.gradient_booster.model.gbtree_model_param = {
          num_parallel_tree: '0',
        }
      },
    ],
    [
      'more features than a packed split can hold',
      'more than 512 features are not supported',
      (json: ModelJson) => {
        json.learner.learner_model_param.num_feature = '513'
      },
    ],
    [
      'out-of-range split indices',
      'split index out of range',
      (json: ModelJson) => {
        json.learner.gradient_booster.model.trees[0].split_indices[0] = 3
      },
    ],
    [
      'fractional left child indices',
      'child index out of range',
      (json: ModelJson) => {
        const tree = json.learner.gradient_booster.model.trees[0]
        ;(tree.left_children as number[])[0] += 0.5
      },
    ],
    [
      'fractional right child indices',
      'child index out of range',
      (json: ModelJson) => {
        json.learner.gradient_booster.model.trees[0].right_children[0] += 0.5
      },
    ],
    [
      'non-array left_children',
      'malformed tree arrays',
      (json: ModelJson) => {
        const tree = json.learner.gradient_booster.model.trees[0]
        // A string has a matching length but is not an array.
        tree.left_children = 'x'.repeat(tree.right_children.length)
      },
    ],
    [
      'malformed feature names',
      'malformed feature_names',
      (json: ModelJson) => {
        json.learner.feature_names = [1, 2, 3]
      },
    ],
  ])('rejects %s', (_, message, mutate) => {
    const json = structuredClone(handWritten) as ModelJson
    mutate(json)
    expect(xgboostModelSchema.safeParse(json)).toMatchObject({
      success: false,
      error: { issues: [{ message: `Invalid XGBoost model: ${message}` }] },
    })
  })
})
