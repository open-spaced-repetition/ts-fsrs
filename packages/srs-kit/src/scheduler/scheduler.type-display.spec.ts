/** biome-ignore-all lint/correctness/noUnusedVariables: type-display fixtures read by LanguageService */
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { numericChrono } from '@/chrono/presets/numeric/chrono.js'
import { defineMiddleware } from '@/middleware/index.js'
import { schedulerStatsMiddleware } from '@/middleware/stats/index.js'
import { SM2_DEFAULT_WEIGHTS, SM2Model } from '@/model/sm2.test.js'
import {
  SM2_SIX_GRADE_DEFAULT_WEIGHTS,
  SM2SixGradeModel,
} from '@/model/sm2-six-grade.test.js'
import { SM2SixGradeHistoryModel } from '@/model/sm2-six-grade-history.test.js'
import type { Grade } from '@/primitives/rating.js'
import type { Mutable, SRSSchema } from '@/schema/index.js'
import { defineStringFieldOutputSchema } from '@/schema/string-field.test.js'
import { defineScheduler } from './define-scheduler.js'
import type { PreviewResult, ScheduleResult } from './fields.js'
import type {
  SchedulerConfigInputOf,
  SchedulerConfigOutputOf,
} from './infer.js'
import type {
  AnySchedulerCore,
  SchedulerCore,
  SchedulerDefaultValue,
  SchedulerNewCardFn,
} from './scheduler.js'
import { sourceMiddleware } from './scheduler.test.js'

const sm2NumericScheduler = defineScheduler({
  model: SM2Model,
  chrono: numericChrono,
}).use(schedulerStatsMiddleware)

type SM2NumericSchedulerConfigInput = SchedulerConfigInputOf<
  typeof sm2NumericScheduler
>
type SM2NumericSchedulerConfigOutput = SchedulerConfigOutputOf<
  typeof sm2NumericScheduler
>

const baseSm2NumericScheduler = defineScheduler({
  model: SM2Model,
  chrono: numericChrono,
})

const sm2NumericCore = sm2NumericScheduler.create({
  config: { weights: SM2_DEFAULT_WEIGHTS },
})

const { model, chrono } = sm2NumericCore

const sourceCardSchema = defineStringFieldOutputSchema({
  field: 'source',
  message: 'Expected source',
})

const auditRevlogSchema = defineStringFieldOutputSchema({
  field: 'audit',
  message: 'Expected audit',
})

const auditMiddlewareName = 'auditMiddleware'

const auditMiddleware = defineMiddleware({
  name: auditMiddlewareName,
  schema: {
    card: sourceCardSchema,
    revlog: auditRevlogSchema,
  },
  defaultValue: {
    card() {
      return { source: 'default' }
    },
    revlog() {
      return { audit: 'default' }
    },
  },
  handlers: {
    review(ctx, next) {
      next()
      ctx.result.card.source = ctx.input.card.source
      ctx.result.revlog.audit = 'default'
    },
  },
})

const namedMiddleware = auditMiddleware

const suspendMiddleware = defineMiddleware({
  name: 'suspendMiddleware',
  scheduleStatus: ['suspend'],
  handlers: {
    review(_ctx, next) {
      next()
    },
  },
})

const sm2WithSuspend = defineScheduler({
  model: SM2Model,
  chrono: numericChrono,
}).use(suspendMiddleware)

const sm2WithSuspendCore = sm2WithSuspend.create({
  config: { weights: SM2_DEFAULT_WEIGHTS },
})

const sm2NumericSchedulerWithMiddleware = defineScheduler({
  model: SM2Model,
  chrono: numericChrono,
}).use(auditMiddleware, schedulerStatsMiddleware)

const sm2NumericCoreWithMiddleware = sm2NumericSchedulerWithMiddleware.create({
  config: { weights: SM2_DEFAULT_WEIGHTS },
})

const defaultNewCard = sm2NumericSchedulerWithMiddleware.defaultValue.newCard(
  {
    operation: 'newCard',
    config: sm2NumericSchedulerWithMiddleware.schema.config.parse({
      weights: SM2_DEFAULT_WEIGHTS,
    }),
    input: sm2NumericSchedulerWithMiddleware.schema.cardInitInput.parse({})
      .input,
  },
  0
)

const sm2NumericNewCard = sm2NumericCoreWithMiddleware.newCard

const sourceChainedNewCard = defineScheduler({
  model: SM2Model,
  chrono: numericChrono,
})
  .use(sourceMiddleware)
  .use(schedulerStatsMiddleware)
  .create({
    config: { weights: SM2_DEFAULT_WEIGHTS, source: 'display' },
  }).newCard

const mappedPreview = sm2NumericCoreWithMiddleware
  .preview({ card: sm2NumericCoreWithMiddleware.newCard({ now: 0 }), now: 0 })
  .map((item) => item)

interface MemoryStateForDisplay {
  readonly stability: number
  readonly difficulty: number
}

type CustomCardForDisplay = Mutable<
  Omit<
    Mutable<MemoryStateForDisplay & { dueAt: Date }> & {
      readonly reps: number
    },
    'dueAt'
  > & {
    readonly dueAt: Date
    readonly learningStep: number
  }
>

type CustomRevlogForDisplay = Mutable<
  Omit<Mutable<{ reviewedAt: Date; readonly rating: Grade }>, 'rating'> & {
    readonly rating: Grade
  }
>
type NewCardEnvForDisplay = {
  readonly config: object
  readonly cardInitInput: { readonly now?: Date }
  readonly card: {
    readonly input: CustomCardForDisplay
    readonly output: CustomCardForDisplay
  }
  readonly revlog: {
    readonly input: CustomRevlogForDisplay
    readonly output: CustomRevlogForDisplay
  }
  readonly chrono: Date
  readonly scheduleStatus: 'new' | 'learning' | 'review'
}

declare const newCardForDisplay: SchedulerNewCardFn<NewCardEnvForDisplay>
function displayNewCard(card: ReturnType<typeof newCardForDisplay>) {
  return card
}

const customNewCardForDisplay = displayNewCard({
  stability: 1,
  difficulty: 2,
  dueAt: new Date(0),
  reps: 0,
  learningStep: 0,
})

declare const coreForDisplay: SchedulerCore<NewCardEnvForDisplay>

function displayForgottenCard(card: ReturnType<typeof coreForDisplay.forget>) {
  return card
}

const forgottenCardForDisplay = displayForgottenCard({
  stability: 1,
  difficulty: 2,
  dueAt: new Date(0),
  reps: 0,
  learningStep: 0,
})

function displayRolledBackCard(
  card: ReturnType<typeof coreForDisplay.rollback>
) {
  return card
}

const rolledBackCardForDisplay = displayRolledBackCard({
  stability: 1,
  difficulty: 2,
  dueAt: new Date(0),
  reps: 0,
  learningStep: 0,
})

type DefaultValueEnvForDisplay = {
  readonly chrono: Date
  readonly config: SRSSchema<{ input: object; output: object }>
  readonly cardInitInput: SRSSchema<{
    input: { readonly now?: Date }
    output: { readonly input: object; readonly now?: unknown }
  }>
  readonly card: SRSSchema<{
    input: CustomCardForDisplay
    output: CustomCardForDisplay
  }>
  readonly revlog: SRSSchema<{
    input: CustomRevlogForDisplay
    output: CustomRevlogForDisplay
  }>
  readonly scheduleStatus: 'new' | 'learning' | 'review'
}

declare const defaultValueForDisplay: SchedulerDefaultValue<DefaultValueEnvForDisplay>

function displayDefaultValueCard(
  card: ReturnType<typeof defaultValueForDisplay.newCard>
) {
  return card
}

const defaultValueCardForDisplay = displayDefaultValueCard({
  stability: 1,
  difficulty: 2,
  dueAt: new Date(0),
  reps: 0,
  learningStep: 0,
  state: 0,
  scheduleStatus: 'new',
})

interface FSRSSchedulerForDisplay {
  readonly preview: () => PreviewResult<
    ScheduleResult<CustomCardForDisplay, CustomRevlogForDisplay>
  >
}

type SchedulerPreviews = ReturnType<FSRSSchedulerForDisplay['preview']>
type SchedulerPreview =
  SchedulerPreviews extends Iterable<infer Preview> ? Preview : never

declare const previewCollectionForDisplay: SchedulerPreviews

function displaySchedulerPreview(preview: SchedulerPreview) {
  return preview
}

const inferredSchedulerPreview = displaySchedulerPreview({
  card: {
    stability: 1,
    difficulty: 2,
    dueAt: new Date(0),
    reps: 0,
    learningStep: 0,
  },
  revlog: {
    reviewedAt: new Date(0),
    rating: 1,
  },
  grade: 1,
})

const sixGradeCore = defineScheduler({
  model: SM2SixGradeModel,
  chrono: numericChrono,
}).create({ config: { weights: SM2_SIX_GRADE_DEFAULT_WEIGHTS } })
const sixGradePreview = sixGradeCore.preview({
  card: sixGradeCore.newCard({ now: 0 }),
  now: 0,
})

const ratingsOf = (core: AnySchedulerCore) => core.ratings

const historyCore = defineScheduler({
  model: SM2SixGradeHistoryModel,
  chrono: numericChrono,
}).create({ config: { weights: SM2_SIX_GRADE_DEFAULT_WEIGHTS } })
type HistoryReviewInput = Parameters<typeof historyCore.review>[0]

const SELF = 'src/scheduler/scheduler.type-display.spec.ts'

/** Type errors of `file` as if it contained `text`. */
function errorsOf(file: string, text: string) {
  const options = {
    ...getTypeDisplayService().getProgram()!.getCompilerOptions(),
    // The default adds dom, where `Prettify` leaves more names unexpanded.
    lib: undefined,
    noErrorTruncation: true,
  }
  const host = ts.createCompilerHost(options)
  const { readFile } = host
  // TypeScript asks with forward slashes, on Windows too.
  host.readFile = (name) =>
    path.resolve(name) === file ? text : readFile(name)
  const program = ts.createProgram([file], options, host)
  return program
    .getSemanticDiagnostics(program.getSourceFile(file))
    .map(({ messageText }) =>
      ts.flattenDiagnosticMessageText(messageText, '\n')
    )
}

describe('defineScheduler type display', () => {
  const service = getTypeDisplayService()

  const expectedSchedulers = {
    baseSm2NumericScheduler: `const baseSm2NumericScheduler: CustomScheduler<"sm2", {
    readonly chrono: number;
    readonly scheduleStatus: "new" | "learning" | "review";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
        };
        output: {
            readonly weights: readonly number[];
        };
    }>;
    readonly cardInitInput: SchedulerCardInitSchema<number>;
    readonly card: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
        };
    }>;
    readonly revlog: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
            readonly rating: Grade;
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
            rating: Grade;
        };
    }>;
}, Model<{
    readonly name: "sm2";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
        };
        output: {
            readonly weights: readonly number[];
        };
    }>;
    readonly memoryState: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
        output: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
    }>;
    readonly algorithm: null;
}>, Chrono<{
    readonly time: SRSSchema<{
        input: {};
        output: number;
    }>;
    readonly fields: {};
}>>`,
    sm2NumericScheduler: `const sm2NumericScheduler: CustomScheduler<"sm2", {
    readonly chrono: number;
    readonly scheduleStatus: "new" | "learning" | "review";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
            readonly clearStatsOnForget?: boolean | undefined;
        };
        output: {
            readonly weights: readonly number[];
            readonly clearStatsOnForget: boolean;
        };
    }>;
    readonly cardInitInput: SchedulerCardInitSchema<number>;
    readonly card: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly reps: number;
            readonly lapses: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            reps: number;
            lapses: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
        };
    }>;
    readonly revlog: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
            readonly rating: Grade;
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
            rating: Grade;
        };
    }>;
}, Model<{
    readonly name: "sm2";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
        };
        output: {
            readonly weights: readonly number[];
        };
    }>;
    readonly memoryState: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
        output: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
    }>;
    readonly algorithm: null;
}>, Chrono<{
    readonly time: SRSSchema<{
        input: {};
        output: number;
    }>;
    readonly fields: {};
}>>`,
    sm2NumericSchedulerWithMiddleware: `const sm2NumericSchedulerWithMiddleware: CustomScheduler<"sm2", {
    readonly chrono: number;
    readonly scheduleStatus: "new" | "learning" | "review";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
            readonly clearStatsOnForget?: boolean | undefined;
        };
        output: {
            readonly weights: readonly number[];
            readonly clearStatsOnForget: boolean;
        };
    }>;
    readonly cardInitInput: SchedulerCardInitSchema<number>;
    readonly card: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly reps: number;
            readonly lapses: number;
            readonly source?: string | undefined;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            reps: number;
            lapses: number;
            source: string;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
        };
    }>;
    readonly revlog: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly audit?: string | undefined;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
            readonly rating: Grade;
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            audit: string;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
            rating: Grade;
        };
    }>;
}, Model<{
    readonly name: "sm2";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
        };
        output: {
            readonly weights: readonly number[];
        };
    }>;
    readonly memoryState: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
        output: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
    }>;
    readonly algorithm: null;
}>, Chrono<{
    readonly time: SRSSchema<{
        input: {};
        output: number;
    }>;
    readonly fields: {};
}>>`,
  }

  const expectedCores = {
    sm2NumericCoreWithMiddleware: `const sm2NumericCoreWithMiddleware: SchedulerCore<{
    readonly config: {
        readonly weights: readonly number[];
        readonly clearStatsOnForget: boolean;
    };
    readonly cardInitInput: {
        readonly now?: number | undefined;
    };
    readonly card: {
        readonly input: {
            readonly source?: string | undefined;
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly reps: number;
            readonly lapses: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
        };
        readonly output: {
            source: string;
            interval: number;
            easeFactor: number;
            reviewStep: number;
            reps: number;
            lapses: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
        };
    };
    readonly revlog: {
        readonly input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly audit?: string | undefined;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
            readonly rating: Grade;
        };
        readonly output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            audit: string;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
            rating: Grade;
        };
    };
    readonly chrono: number;
    readonly scheduleStatus: "new" | "learning" | "review";
}, ModelCore<{
    readonly config: {
        readonly weights: readonly number[];
    };
    readonly memoryState: {
        readonly interval: number;
        readonly easeFactor: number;
        readonly reviewStep: number;
    };
    readonly algorithm: null;
}>, ChronoCore<number>>`,
    sm2NumericCore: `const sm2NumericCore: SchedulerCore<{
    readonly config: {
        readonly weights: readonly number[];
        readonly clearStatsOnForget: boolean;
    };
    readonly cardInitInput: {
        readonly now?: number | undefined;
    };
    readonly card: {
        readonly input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly reps: number;
            readonly lapses: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
        };
        readonly output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            reps: number;
            lapses: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
        };
    };
    readonly revlog: {
        readonly input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review";
            readonly rating: Grade;
        };
        readonly output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review";
            rating: Grade;
        };
    };
    readonly chrono: number;
    readonly scheduleStatus: "new" | "learning" | "review";
}, ModelCore<{
    readonly config: {
        readonly weights: readonly number[];
    };
    readonly memoryState: {
        readonly interval: number;
        readonly easeFactor: number;
        readonly reviewStep: number;
    };
    readonly algorithm: null;
}>, ChronoCore<number>>`,
  }

  const expectedPreviews = {
    sixGradePreview: `const sixGradePreview: GradedPreviewResult<{
    card: {
        interval: number;
        easeFactor: number;
        reviewStep: number;
        state: State;
        scheduleStatus: "new" | "learning" | "review";
    };
    revlog: {
        interval: number;
        easeFactor: number;
        reviewStep: number;
        state: State;
        scheduleStatus: "new" | "learning" | "review";
        rating: 0 | 1 | 2 | 3 | 4 | 5;
    };
}, 0 | 1 | 2 | 3 | 4 | 5>`,
    previewCollectionForDisplay: `const previewCollectionForDisplay: PreviewResult<{
    card: {
        reps: number;
        stability: number;
        difficulty: number;
        dueAt: Date;
        learningStep: number;
    };
    revlog: {
        reviewedAt: Date;
        rating: Grade;
    };
}>`,
    mappedPreview: `const mappedPreview: {
    card: {
        source: string;
        interval: number;
        easeFactor: number;
        reviewStep: number;
        reps: number;
        lapses: number;
        state: State;
        scheduleStatus: "new" | "learning" | "review";
    };
    revlog: {
        interval: number;
        easeFactor: number;
        reviewStep: number;
        audit: string;
        state: State;
        scheduleStatus: "new" | "learning" | "review";
        rating: Grade;
    };
    readonly grade: Grade;
}[]`,
    inferredSchedulerPreview: `const inferredSchedulerPreview: {
    card: {
        reps: number;
        stability: number;
        difficulty: number;
        dueAt: Date;
        learningStep: number;
    };
    revlog: {
        reviewedAt: Date;
        rating: Grade;
    };
    readonly grade: Grade;
}`,
  }

  const expectedDefaultValues = {
    customNewCardForDisplay: `const customNewCardForDisplay: {
    reps: number;
    stability: number;
    difficulty: number;
    dueAt: Date;
    learningStep: number;
}`,
    forgottenCardForDisplay: `const forgottenCardForDisplay: {
    reps: number;
    stability: number;
    difficulty: number;
    dueAt: Date;
    learningStep: number;
}`,
    rolledBackCardForDisplay: `const rolledBackCardForDisplay: {
    reps: number;
    stability: number;
    difficulty: number;
    dueAt: Date;
    learningStep: number;
}`,
    defaultValueCardForDisplay: `const defaultValueCardForDisplay: {
    reps: number;
    stability: number;
    difficulty: number;
    dueAt: Date;
    learningStep: number;
    state: State;
    scheduleStatus: "new" | "learning" | "review";
}`,
    defaultNewCard: `const defaultNewCard: {
    source: string;
    interval: number;
    easeFactor: number;
    reviewStep: number;
    reps: number;
    lapses: number;
    state: State;
    scheduleStatus: "new" | "learning" | "review";
}`,
  }

  const expectedNewCards = {
    sm2NumericNewCard: `const sm2NumericNewCard: (options?: {
    readonly now?: number | undefined;
} | undefined) => {
    source: string;
    interval: number;
    easeFactor: number;
    reviewStep: number;
    reps: number;
    lapses: number;
    state: State;
    scheduleStatus: "new" | "learning" | "review";
}`,
    sourceChainedNewCard: `const sourceChainedNewCard: (options?: {
    readonly source?: string | undefined;
    readonly now?: number | undefined;
} | undefined) => {
    source: string;
    interval: number;
    easeFactor: number;
    reviewStep: number;
    reps: number;
    lapses: number;
    state: State;
    scheduleStatus: "new" | "learning" | "review";
}`,
  }

  const expectedSuspend = {
    sm2WithSuspend: `const sm2WithSuspend: CustomScheduler<"sm2", {
    readonly chrono: number;
    readonly scheduleStatus: "new" | "learning" | "review" | "suspend";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
        };
        output: {
            readonly weights: readonly number[];
        };
    }>;
    readonly cardInitInput: SchedulerCardInitSchema<number>;
    readonly card: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review" | "suspend";
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review" | "suspend";
        };
    }>;
    readonly revlog: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review" | "suspend";
            readonly rating: Grade;
        };
        output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review" | "suspend";
            rating: Grade;
        };
    }>;
}, Model<{
    readonly name: "sm2";
    readonly config: SRSSchema<{
        input: {
            readonly weights: readonly number[];
        };
        output: {
            readonly weights: readonly number[];
        };
    }>;
    readonly memoryState: SRSSchema<{
        input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
        output: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
        };
    }>;
    readonly algorithm: null;
}>, Chrono<{
    readonly time: SRSSchema<{
        input: {};
        output: number;
    }>;
    readonly fields: {};
}>>`,
    sm2WithSuspendCore: `const sm2WithSuspendCore: SchedulerCore<{
    readonly config: {
        readonly weights: readonly number[];
    };
    readonly cardInitInput: {
        readonly now?: number | undefined;
    };
    readonly card: {
        readonly input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review" | "suspend";
        };
        readonly output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review" | "suspend";
        };
    };
    readonly revlog: {
        readonly input: {
            readonly interval: number;
            readonly easeFactor: number;
            readonly reviewStep: number;
            readonly state: State;
            readonly scheduleStatus: "new" | "learning" | "review" | "suspend";
            readonly rating: Grade;
        };
        readonly output: {
            interval: number;
            easeFactor: number;
            reviewStep: number;
            state: State;
            scheduleStatus: "new" | "learning" | "review" | "suspend";
            rating: Grade;
        };
    };
    readonly chrono: number;
    readonly scheduleStatus: "new" | "learning" | "review" | "suspend";
}, ModelCore<{
    readonly config: {
        readonly weights: readonly number[];
    };
    readonly memoryState: {
        readonly interval: number;
        readonly easeFactor: number;
        readonly reviewStep: number;
    };
    readonly algorithm: null;
}>, ChronoCore<number>>`,
  }

  const expectedMiddlewares = {
    namedMiddleware: `const namedMiddleware: Middleware<"auditMiddleware", {
    readonly card: SRSSchema<{
        input: {};
        output: {
            readonly source: string;
        };
    }>;
    readonly revlog: SRSSchema<{
        input: {};
        output: {
            readonly audit: string;
        };
    }>;
}>`,
  }

  const expectedConfigs = {
    SM2NumericSchedulerConfigInput: `type SM2NumericSchedulerConfigInput = {
    readonly weights: readonly number[];
    readonly clearStatsOnForget?: boolean | undefined;
}`,
    SM2NumericSchedulerConfigOutput: `type SM2NumericSchedulerConfigOutput = {
    readonly weights: readonly number[];
    readonly clearStatsOnForget: boolean;
}`,
  }

  it('keeps scheduler hovers readable with custom env', () => {
    for (const [marker, expected] of Object.entries(expectedSchedulers)) {
      expect(quickInfoAt(service, SELF, marker)).toBe(expected)
    }
  })

  it('shows SchedulerCore<T> for scheduler.create()', () => {
    for (const [marker, expected] of Object.entries(expectedCores)) {
      expect(quickInfoAt(service, SELF, marker)).toBe(expected)
    }
  })

  it('shows labeled preview types and flat mapped fields', () => {
    for (const [marker, expected] of Object.entries(expectedPreviews)) {
      expect(quickInfoAt(service, SELF, marker)).toBe(expected)
    }
  })

  it('shows flattened card types for card-returning APIs', () => {
    for (const [marker, expected] of Object.entries(expectedDefaultValues)) {
      expect(quickInfoAt(service, SELF, marker)).toBe(expected)
    }
  })

  it('shows flattened newCard options and card', () => {
    for (const [marker, expected] of Object.entries(expectedNewCards)) {
      expect(quickInfoAt(service, SELF, marker)).toBe(expected)
    }
  })

  it('extends scheduleStatus with middleware-contributed status', () => {
    for (const [marker, expected] of Object.entries(expectedSuspend)) {
      expect(quickInfoAt(service, SELF, marker)).toBe(expected)
    }
  })

  it('keeps middleware names readable', () => {
    for (const [marker, expected] of Object.entries(expectedMiddlewares)) {
      expect(quickInfoAt(service, SELF, marker)).toBe(expected)
    }
  })

  it('shows the flattened scheduler config input and output', () => {
    for (const [marker, expected] of Object.entries(expectedConfigs)) {
      expect(quickInfoAt(service, SELF, marker)).toBe(expected)
    }
  })

  it('lists the accepted grades and the env in errors', () => {
    const file = path.resolve('src/scheduler/wrong-use.ts')
    const wrongUse = (model: string, use: string) => `
import { numericChrono } from '@/chrono/presets/numeric/index.js'
import { SM2Model } from '@/model/sm2.test.js'
import { SM2SixGradeModel } from '@/model/sm2-six-grade.test.js'
import { defineScheduler } from './define-scheduler.js'
declare const value: never, six: boolean
const definition = defineScheduler({ model: ${model}, chrono: numericChrono })
const core = definition.create(value)
${use}`
    const wrongGrade = (model: string, grade: number) =>
      wrongUse(model, `core.review({ card: value, grade: ${grade} })`)
    expect([
      errorsOf(file, wrongGrade('SM2Model', 5)),
      errorsOf(file, wrongGrade('SM2SixGradeModel', 9)),
      errorsOf(file, wrongGrade('six ? SM2SixGradeModel : SM2Model', 5)),
      errorsOf(file, wrongUse('SM2Model', 'const text: string = core')),
    ]).toEqual([
      ["Type '5' is not assignable to type '1 | 2 | 3 | 4'."],
      ["Type '9' is not assignable to type '0 | 1 | 2 | 3 | 4 | 5'."],
      ["Type '5' is not assignable to type '1 | 2 | 3 | 4'."],
      [
        expect.stringMatching(
          /^Type 'SchedulerCore<SchedulerCoreEnv<{ .* }>, ModelCore</
        ),
      ],
    ])
  })

  // TS 5 needs this form, but the tests do not run TS 5.
  it('shows the ratings of an any env as a Readonly copy', () => {
    expect(quickInfoAt(service, SELF, 'core.ratings')).toBe(
      '(property) MemorySchedulerCore<any, AnyModelCore, AnyChronoCore>.ratings: Readonly<SchedulerRatings<number, number, number>>'
    )
  })

  it('emits valid declarations for generic callers', () => {
    const source = path.resolve('src/scheduler/scheduler.test.ts')
    const declaration = source.replace(/\.ts$/, '.d.ts')
    const { text } = service.getEmitOutput(source, true).outputFiles[0]

    expect(errorsOf(declaration, text)).toEqual([])
    // The type arguments of import("...").X<...> are not checked.
    expect(text).not.toMatch(/\b(Left|Right)\b/)
  })

  // Queried last so its types cannot reorder the hovers above.
  it('flattens review input fields next to the card and grade', () => {
    expect(
      quickInfoAt(service, SELF, 'HistoryReviewInput')
    ).toBe(`type HistoryReviewInput = {
    readonly card: {
        readonly interval: number;
        readonly easeFactor: number;
        readonly reviewStep: number;
        readonly state: State;
        readonly scheduleStatus: "new" | "learning" | "review";
    };
    readonly grade: 0 | 1 | 2 | 3 | 4 | 5;
    readonly now?: number | undefined;
    readonly history: ReviewHistory;
}`)
  })
}, 60_000)
