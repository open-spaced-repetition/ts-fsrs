import type { ChronoCore, ChronoNormalizedTime } from '@/chrono/chrono.js'
import { State } from '@/primitives/state.js'
import { SRSOperationError, SRSSchemaError } from '@/schema/index.js'

/** What a review requires and writes under a chronology's `timeBasis`. */
export interface TimeBasisRules {
  /** Rejects a card without the last review time this time basis reads. */
  checkLastReview(
    card: { readonly state: State },
    time: ChronoNormalizedTime<unknown>
  ): void
  /**
   * The time written on the card. `scheduledDays` is checked right away; the
   * time is left to the returned function, as a chronology that writes no card
   * fields may not support `add`.
   */
  cardTime<Time>(
    chrono: ChronoCore<Time>,
    now: Time,
    scheduledDays: number | undefined
  ): () => Time
  /** The time written on the revlog. */
  revlogTime<Time>(time: ChronoNormalizedTime<Time>, now: Time): Time
}

/** The card stores when it is next due, the revlog when it was due. */
export const scheduledTimeBasis: TimeBasisRules = {
  checkLastReview() {},
  cardTime(chrono, now, scheduledDays) {
    if (scheduledDays === undefined) {
      throw new Error('Expected scheduledDays after review middleware')
    }
    return () => chrono.add(now, scheduledDays)
  },
  revlogTime: (time) => time.current,
}

/** No interval is solved: the card and the revlog store the review time. */
export const reviewedTimeBasis: TimeBasisRules = {
  checkLastReview(card, time) {
    if (card.state !== State.New && time.previous == null) {
      throw new SRSSchemaError([
        { message: 'Expected the last review time of a reviewed card' },
      ])
    }
  },
  cardTime(_chrono, now, scheduledDays) {
    if (scheduledDays !== undefined) {
      throw new SRSOperationError(
        'Unexpected scheduledDays: a chrono with a reviewed time basis schedules no interval'
      )
    }
    return () => now
  },
  revlogTime: (_time, now) => now,
}
