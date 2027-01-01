import { defineModel } from './model.js'
import { SM2Model } from './sm2.test.js'

/**
 * The memory of SM2 alone: `create` returns no `nextInterval`, so it fits a
 * chronology with a `reviewed` time basis.
 */
export const SM2MemoryModel = defineModel({
  name: 'sm2-memory',
  schema: SM2Model.schema,
  defaultValue: SM2Model.defaultValue,
  create(ctx) {
    const { config, bounds, algorithm, step, forgettingCurve, forward } =
      SM2Model.create(ctx)
    return { config, bounds, algorithm, step, forgettingCurve, forward }
  },
})
