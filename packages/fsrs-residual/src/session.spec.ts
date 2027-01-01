import { Rating, State } from 'ts-fsrs'
import {
  FSRS7_DEFAULT_WEIGHTS,
  FSRS7_MODEL_BOUNDS,
  FSRS7Algorithm,
} from 'ts-fsrs/models/fsrs-7'
import { describe, expect, it } from 'vitest'
import { baseline36 } from './__fixtures__/test-utils.js'
import {
  applySessionReview,
  createSessionState,
  predictNow,
  type ResidualRevlog,
  type ResidualSessionReview,
  type ResidualSessionState,
  rebuildSessionState,
  replayCard,
  residualConfigSchema,
  residualSessionStateSchema,
} from './index.js'

const DAY = 86_400_000
const HOUR = 3_600_000
const t0 = Date.UTC(2026, 2, 1, 8)
const fsrs = new FSRS7Algorithm(FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS)
const at = (hours: number) => new Date(t0 + hours * HOUR)

const booster = residualConfigSchema.parse({ model: baseline36(), alpha: 1 })

const neutral = {
  recall20: 0.85,
  recall200: 0.85,
  recall50SameDay: 0.85,
  recall50LongTerm: 0.85,
  err50: 0,
  err100SameDay: 0,
  err100LongTerm: 0,
  lastScoredDay: null,
  day: null,
  nthToday: 0,
}

/**
 * Two cards, with management events, a review with an unknown state, the
 * same day and across days, and card `a` learned again from New.
 */
const stream: readonly ResidualRevlog[] = [
  { cardId: 'a', reviewTime: at(0), rating: Rating.Good, state: State.New },
  { cardId: 'b', reviewTime: at(0.2), rating: Rating.Again, state: State.New },
  { cardId: 'b', reviewTime: at(0.4), rating: Rating.Good },
  { cardId: 'a', reviewTime: at(0.5), rating: Rating.Manual },
  { cardId: 'a', reviewTime: at(30), rating: Rating.Hard, state: State.Review },
  { cardId: 'b', reviewTime: at(55), rating: Rating.Good, state: State.Review },
  { cardId: 'a', reviewTime: at(130), rating: Rating.Again },
  { cardId: 'a', reviewTime: at(130.3), rating: Rating.Good },
  { cardId: 'b', reviewTime: at(131), rating: Rating.Manual },
  { cardId: 'a', reviewTime: at(200), rating: Rating.Good, state: State.New },
  { cardId: 'a', reviewTime: at(201), rating: Rating.Easy },
  { cardId: 'b', reviewTime: at(250), rating: Rating.Easy },
]

/** The O(1) review of stream[index], from the card's own snapshot. */
function counted(
  index: number,
  session: ResidualSessionState
): ResidualSessionReview {
  const entry = stream[index]
  const time = (entry.reviewTime as Date).getTime()
  const day = Math.floor(time / DAY)
  const own = stream
    .slice(0, index)
    .filter(({ cardId }) => cardId === entry.cardId)
  const card = entry.state === State.New ? undefined : replayCard(own, fsrs)
  if (card === undefined) return { day, rating: entry.rating }
  const { baseP, deltaT } = predictNow({
    booster,
    snapshot: card,
    now: entry.reviewTime,
    session,
    fsrs,
  })
  return { day, rating: entry.rating, p: baseP, sameDay: deltaT < 1 }
}

describe('residual session state', () => {
  it('starts neutral, frozen and JSON-safe', () => {
    const state = createSessionState()
    expect(state).toEqual(neutral)
    expect(Object.isFrozen(state)).toBe(true)
    expect(JSON.parse(JSON.stringify(state))).toEqual(state)
    expect(rebuildSessionState([], fsrs)).toEqual(state)
  })

  it('counts first reviews and scores the others, as UserAcc does', () => {
    const first = applySessionReview(createSessionState(), {
      day: 10,
      rating: Rating.Good,
    }).nextState
    expect(first).toEqual({ ...neutral, day: 10, nthToday: 1 })
    const p = 0.8
    const lapse = applySessionReview(first, {
      day: 10,
      rating: Rating.Again,
      p,
      sameDay: true,
    }).nextState
    expect(lapse).toEqual({
      recall20: 0.95 * 0.85 + 0.05 * 0,
      recall200: 0.995 * 0.85 + 0.005 * 0,
      recall50SameDay: 0.98 * 0.85 + 0.02 * 0,
      recall50LongTerm: 0.85,
      err50: 0.98 * 0 + 0.02 * (0 - p),
      err100SameDay: 0.99 * 0 + 0.01 * (0 - p),
      err100LongTerm: 0,
      lastScoredDay: 10,
      day: 10,
      nthToday: 2,
    })
    const later = applySessionReview(lapse, {
      day: 12,
      rating: Rating.Hard,
      p: 0.6,
      sameDay: false,
    }).nextState
    expect(later).toEqual({
      recall20: 0.95 * lapse.recall20 + 0.05 * 1,
      recall200: 0.995 * lapse.recall200 + 0.005 * 1,
      recall50SameDay: lapse.recall50SameDay,
      recall50LongTerm: 0.98 * 0.85 + 0.02 * 1,
      err50: 0.98 * lapse.err50 + 0.02 * (1 - 0.6),
      err100SameDay: lapse.err100SameDay,
      err100LongTerm: 0.99 * 0 + 0.01 * (1 - 0.6),
      lastScoredDay: 12,
      day: 12,
      nthToday: 1,
    })
    // A first review on a later day moves the day but not the scored day.
    expect(
      applySessionReview(later, { day: 13, rating: Rating.Good }).nextState
    ).toEqual({ ...later, day: 13, nthToday: 1 })
  })

  it('is pure, and its snapshots undo any number of reviews exactly', () => {
    const transitions = []
    let state = createSessionState()
    for (let index = 0; index < stream.length; index++) {
      if (stream[index].rating === Rating.Manual) continue
      const before = structuredClone(state)
      const transition = applySessionReview(state, counted(index, state))
      expect(transition.undoSnapshot).toBe(state)
      expect(state).toEqual(before)
      expect(Object.isFrozen(transition.nextState)).toBe(true)
      transitions.push(transition)
      state = transition.nextState
    }
    expect(transitions).toHaveLength(10)
    for (const { nextState, undoSnapshot } of transitions.toReversed()) {
      expect(state).toBe(nextState)
      state = undoSnapshot
    }
    expect(state).toBe(createSessionState())
  })

  it('equals a full replay of the stream after every counted review', () => {
    let state = createSessionState()
    for (let index = 0; index < stream.length; index++) {
      if (stream[index].rating !== Rating.Manual) {
        state = applySessionReview(state, counted(index, state)).nextState
      }
      expect(state).toEqual(
        rebuildSessionState(stream.slice(0, index + 1), fsrs)
      )
    }
    // Card a's second New review restarted it: counted, not scored.
    const before = rebuildSessionState(stream.slice(0, 9), fsrs)
    const restarted = rebuildSessionState(stream.slice(0, 10), fsrs)
    expect(restarted).toEqual({ ...before, day: restarted.day, nthToday: 1 })
  })

  it('skips management events and counts study days', () => {
    const managed = stream.filter(({ rating }) => rating !== Rating.Manual)
    expect(rebuildSessionState(managed, fsrs)).toEqual(
      rebuildSessionState(stream, fsrs)
    )
    // 08:00 and 08:12 UTC on the same date, but a study day starting at 08:06.
    const pair: ResidualRevlog[] = [
      { cardId: 'x', reviewTime: at(0), rating: Rating.Good, state: State.New },
      { cardId: 'x', reviewTime: at(0.2), rating: Rating.Good },
    ]
    const studyDay = (time: number) => Math.floor((time - 8.1 * HOUR) / DAY)
    const utc = rebuildSessionState(pair, fsrs)
    const shifted = rebuildSessionState(pair, fsrs, studyDay)
    expect([utc.nthToday, utc.recall50SameDay]).toEqual([2, 0.98 * 0.85 + 0.02])
    expect([shifted.nthToday, shifted.recall50LongTerm]).toEqual([
      1,
      0.98 * 0.85 + 0.02,
    ])
  })

  it.each([
    ['a fractional day', { day: 1.5, rating: 3 }],
    ['a manual rating', { day: 1, rating: 0 }],
    ['rating 5', { day: 1, rating: 5 }],
    ['p = 0', { day: 1, rating: 3, p: 0, sameDay: false }],
    ['p = 1', { day: 1, rating: 3, p: 1, sameDay: false }],
    ['p = NaN', { day: 1, rating: 3, p: Number.NaN, sameDay: false }],
    ['p without sameDay', { day: 1, rating: 3, p: 0.9 }],
  ])('rejects a review with %s', (_, review) => {
    expect(() =>
      applySessionReview(createSessionState(), review as ResidualSessionReview)
    ).toThrow()
  })

  it('parses persisted states and rejects broken ones', () => {
    let state = createSessionState()
    for (let index = 0; index < stream.length; index++) {
      if (stream[index].rating === Rating.Manual) continue
      state = applySessionReview(state, counted(index, state)).nextState
    }
    const parsed = residualSessionStateSchema.parse(
      JSON.parse(JSON.stringify(state))
    )
    expect(parsed).toEqual(state)
    expect(Object.isFrozen(parsed)).toBe(true)
    for (const broken of [
      { ...state, err50: Number.NaN },
      { ...state, recall20: Number.POSITIVE_INFINITY },
      { ...state, day: 1.5 },
      { ...state, nthToday: -1 },
      { ...state, lastScoredDay: undefined },
      JSON.parse(JSON.stringify({ ...state, err50: Number.NaN })),
    ]) {
      expect(residualSessionStateSchema.safeParse(broken).success).toBe(false)
    }
  })
})
