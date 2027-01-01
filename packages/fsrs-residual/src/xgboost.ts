import { isObject } from '@open-spaced-repetition/srs-kit/schema'
import * as z from 'zod/mini'
import { fields, schemaOf } from './schema.js'

const numbers = (value: unknown): readonly number[] =>
  Array.isArray(value) ? value : []

const isIndex = (value: number, after: number, end: number) =>
  Number.isInteger(value) && value > after && value < end

/** The trees flattened for `predictMargin`, or why they are unsupported. */
function compile(json: unknown) {
  const { learner } = fields(json)
  if (!isObject(learner)) return 'missing learner'
  const { gradient_booster, learner_model_param, feature_names } = learner
  const { name, model } = fields(gradient_booster)
  if (name !== 'gbtree') return 'only gbtree boosters are supported'
  const { gbtree_model_param, trees } = fields(model)
  const param = fields(learner_model_param)
  const numFeatures = Number(param.num_feature)
  if (!isIndex(numFeatures, 0, Infinity)) return 'missing num_feature'
  if (numFeatures > 512) return 'more than 512 features are not supported'
  for (const key of ['num_class', 'num_target'])
    if (Number(param[key]) > 1) return `${key} > 1 is not supported`
  // One tree per boosting round, so a round limit is a tree limit.
  const { num_parallel_tree = 1 } = fields(gbtree_model_param)
  if (Number(num_parallel_tree) !== 1)
    return 'num_parallel_tree > 1 is not supported'
  if (!Array.isArray(trees) || !trees.length) return 'missing trees'
  const names = z.optional(z.array(z.string())).safeParse(feature_names)
  if (!names.success) return 'malformed feature_names'

  const roots: number[] = []
  const splits: number[] = []
  const cond: number[] = []
  for (const json of trees) {
    const tree = fields(json)
    const left = numbers(tree.left_children)
    const right = numbers(tree.right_children)
    const features = numbers(tree.split_indices)
    const values = numbers(tree.split_conditions)
    const defaultLeft = numbers(tree.default_left)
    const others = [right, features, values, defaultLeft]
    const size = left.length
    if (!size || others.some(({ length }) => length !== size))
      return 'malformed tree arrays'
    if (numbers(tree.split_type).some((type) => type !== 0))
      return 'categorical splits are not supported'
    const root = splits.length
    roots.push(root)
    // Renumbers the nodes breadth first, which puts siblings side by side.
    const order = [0]
    for (const node of order) {
      const value = values[node]
      if (typeof value !== 'number' || !Number.isFinite(Math.fround(value)))
        return 'non-finite split condition'
      cond.push(value)
      if (left[node] === -1) {
        splits.push(-1)
        continue
      }
      // Children follow their parent and have no other, so the walk ends.
      const children = [right[node], left[node]]
      const isChild = (child: number) => isIndex(child, node, size)
      if (order.length + 2 > size || !children.every(isChild))
        return 'child index out of range'
      const feature = features[node]
      if (!isIndex(feature, -1, numFeatures)) return 'split index out of range'
      const column = feature + (defaultLeft[node] ? numFeatures : 0)
      splits.push(1024 * (root + order.length) + column)
      order.push(...children)
    }
  }
  if (splits.length > 2 ** 21) return 'too many nodes'
  return Object.freeze({
    numFeatures,
    featureNames: names.data?.length ? Object.freeze(names.data) : undefined,
    roots: Int32Array.from(roots), // the first node of each tree
    // -1 for a leaf, else 1024 times the right child, which the left one
    // follows, plus the split feature, plus `numFeatures` where NaN goes left.
    splits: Int32Array.from(splits),
    cond: Float32Array.from(cond), // split thresholds and leaf values
  })
}

/** Reads the JSON of a single-output gbtree without categorical splits. */
export const xgboostModelSchema = schemaOf(compile, 'Invalid XGBoost model: ')
export type XGBoostTrees = z.output<typeof xgboostModelSchema>

const scratch = new Float32Array(1024)

/**
 * One row of `inplace_predict(x, base_margin, iteration_range=(0, trees),
 * predict_type="margin")`, bit for bit: XGBoost ignores `base_score` then, and
 * compares features and adds leaves in float32, in tree order.
 */
export function predictMargin(
  model: XGBoostTrees,
  x: ArrayLike<number>,
  baseMargin: number,
  trees: number = model.roots.length
): number {
  const { numFeatures, roots, splits, cond } = model
  const row = scratch
  // Twice, as NaN is below no threshold and goes right: the splits that send
  // it left read the second copy, where it is -Infinity.
  for (let i = 0; i < numFeatures; i++) {
    row[i] = x[i]
    row[numFeatures + i] = Number.isNaN(x[i]) ? -Infinity : x[i]
  }
  let margin = Math.fround(baseMargin)
  for (let k = 0; k < trees; k++) {
    let node = roots[k]
    for (let split = splits[node]; split >= 0; split = splits[node]) {
      // Added, not branched on: the CPU cannot predict which way a split goes.
      node = (split >> 10) + Number(row[split & 1023] < cond[node])
    }
    margin = Math.fround(margin + cond[node])
  }
  return margin
}
