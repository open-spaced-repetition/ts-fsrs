import { readFileSync } from 'node:fs'
import { RESIDUAL_FEATURE_NAMES, type ResidualHistoryName } from '../post.js'

export const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), 'utf8'))

type TreeJson = {
  left_children: number[]
  right_children: number[]
  split_indices: number[]
  split_conditions: number[]
  default_left: number[]
  split_type: number[]
}
type BoosterJson = {
  learner: {
    feature_names: string[]
    gradient_booster: { name: 'gbtree'; model: { trees: TreeJson[] } }
    learner_model_param: { num_feature: string; num_target: string }
  }
}

/** One-leaf constant-margin 36-column booster. */
export function baseline36(leaf = 0.01): BoosterJson {
  return {
    learner: {
      feature_names: [...RESIDUAL_FEATURE_NAMES],
      gradient_booster: {
        name: 'gbtree',
        model: {
          trees: [
            {
              left_children: [-1],
              right_children: [-1],
              split_indices: [-1],
              split_conditions: [leaf],
              default_left: [0],
              split_type: [0],
            },
          ],
        },
      },
      learner_model_param: { num_feature: '36', num_target: '1' },
    },
  }
}

/** Leaf unit of `historyBooster`, exact in float32. */
export const UNIT = 2 ** -10

/**
 * The tree of one history column at `feature`, leaf values in units, with
 * the indices of its leaves. Only the root sends missing values left.
 */
function historyTree(feature: number, name: ResidualHistoryName) {
  const f = feature
  return name === 'prev_card_state'
    ? {
        left_children: [1, -1, 3, -1, 5, -1, 7, -1, -1],
        right_children: [2, -1, 4, -1, 6, -1, 8, -1, -1],
        split_indices: [f, 0, f, 0, f, 0, f, 0, 0],
        split_conditions: [-0.5, 5, 0.5, 1, 1.5, 2, 2.5, 3, 4],
        leaves: [1, 3, 5, 7, 8],
      }
    : {
        left_children: [1, -1, 3, -1, 5, -1, -1],
        right_children: [2, -1, 4, -1, 6, -1, -1],
        split_indices: [f, 0, f, 0, f, 0, 0],
        split_conditions: [-0.5, 8, 0.5, 16, 7.5, 24, 32],
        leaves: [1, 3, 5, 6],
      }
}

/**
 * A hand-written booster over the 36 and `columns`, nothing trained: one tree
 * per history column, splitting on that column alone. Over the base margin it
 * adds, in `UNIT`s:
 * - prev_card_state: 1, 2, 3, 4 for states 0-3, and 5 when missing;
 * - log1p_prev_card_duration_ms: 8 when missing, 16 below 0.5 (0 ms), 24
 *   below 7.5 (up to 1807 ms) and 32 from there.
 */
export function historyBooster(
  columns: readonly ResidualHistoryName[],
  { names = true } = {}
) {
  const trees = columns.map((name, k) => {
    const { leaves, ...tree } = historyTree(
      RESIDUAL_FEATURE_NAMES.length + k,
      name
    )
    for (const node of leaves) tree.split_conditions[node] *= UNIT
    const nodes = tree.left_children.length
    return {
      ...tree,
      default_left: tree.left_children.map((_, node) => (node === 0 ? 1 : 0)),
      split_type: new Array(nodes).fill(0),
    }
  })
  const featureNames: string[] = names
    ? [...RESIDUAL_FEATURE_NAMES, ...columns]
    : []
  return {
    learner: {
      feature_names: featureNames,
      gradient_booster: {
        name: 'gbtree',
        model: {
          gbtree_model_param: {
            num_parallel_tree: '1',
            num_trees: String(trees.length),
          },
          trees,
        },
      },
      learner_model_param: {
        base_score: '5E-1',
        num_class: '0',
        num_feature: String(RESIDUAL_FEATURE_NAMES.length + columns.length),
        num_target: '1',
      },
    },
  }
}

export const history38 = historyBooster([
  'prev_card_state',
  'log1p_prev_card_duration_ms',
])
// Split on cross-card recall20 to make stale session inputs observable.
history38.learner.gradient_booster.model.trees.push({
  left_children: [1, -1, -1],
  right_children: [2, -1, -1],
  split_indices: [31, 0, 0],
  split_conditions: [0.85, -0.25, 0.25],
  default_left: [1, 0, 0],
  split_type: [0, 0, 0],
})
history38.learner.gradient_booster.model.gbtree_model_param.num_trees = '3'
