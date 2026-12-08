import {
  dateChrono,
  defineMiddleware,
  defineModel,
  defineScheduler,
  Rating,
} from 'ts-fsrs'
import { Reschedule } from 'ts-fsrs/reschedule'
import { z } from 'zod'

const hintModel = defineModel({
  name: 'hint-model',
  schema: {
    config: z.object({}),
    memoryState: z.object({ stability: z.number() }),
    reviewInput: z.object({ hintUsed: z.boolean() }),
  },
  defaultValue: { memoryState: () => ({ stability: 1 }) },
  create: ({ config }) => ({
    config,
    bounds: { sMin: 0.1, sMax: 100 },
    algorithm: 'hint-model' as const,
    step: ({ memoryState, reviewInput }) => ({
      stability: (memoryState?.stability ?? 1) * (reviewInput.hintUsed ? 1 : 2),
    }),
    nextInterval: ({ stability }) => stability,
    forgettingCurve: () => 0.9,
    forward: ({ history, initialState }) => {
      let state = initialState ?? null
      return history.map(({ reviewInput }) => {
        state = {
          stability: (state?.stability ?? 1) * (reviewInput.hintUsed ? 1 : 2),
        }
        return state
      })
    },
  }),
})

const boostMiddleware = defineMiddleware({
  name: 'boost',
  schema: {
    reviewInput: z.object({ boost: z.number().default(1) }),
  },
  handlers: {
    nextInterval(ctx, next) {
      next()
      if (ctx.scheduledDays !== undefined) {
        ctx.scheduledDays *= ctx.input.boost
      }
    },
  },
})

const scheduler = defineScheduler({
  model: hintModel,
  chrono: dateChrono,
})
  .use(boostMiddleware)
  .create({ config: {} })

const now = new Date('2026-01-01T00:00:00.000Z')
const card = scheduler.newCard({ now })
const reviewed = scheduler.review({
  card,
  grade: Rating.Good,
  now,
  hintUsed: true,
  boost: 2,
})
const previewCount = Array.from(
  scheduler.preview({ card, now, hintUsed: true, boost: 2 })
).length
const queriedDays = scheduler.nextInterval({ stability: 1 }, 0.9, {
  card,
  grade: Rating.Good,
  elapsedDays: 0,
  hintUsed: false,
  boost: 2,
})
const forwarded = scheduler.forward({
  history: [
    { rating: Rating.Good, reviewTime: now, hintUsed: false, boost: 1 },
  ],
})

const reschedule = new Reschedule(scheduler)
// replay() reads only model.schema.reviewInput; middleware fields are not required.
const replayed = reschedule.replay({
  history: [{ rating: Rating.Good, reviewTime: now, hintUsed: true }],
})
// reschedule() runs the scheduler, so each item carries model and middleware fields.
const rescheduled = reschedule.reschedule({
  history: [{ rating: Rating.Good, reviewTime: now, hintUsed: true, boost: 2 }],
})

console.log(
  JSON.stringify({
    reviewStability: reviewed.card.stability,
    reviewDue: reviewed.card.dueAt.toISOString(),
    previewCount,
    queriedDays,
    forwardStability: forwarded[0]?.card.stability,
    replayStability: replayed.memoryState.stability,
    rescheduleDue: rescheduled.card.dueAt.toISOString(),
  })
)
