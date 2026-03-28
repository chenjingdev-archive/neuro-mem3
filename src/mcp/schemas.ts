import * as z from 'zod/v4';

export const DEFAULT_INSPECT_EVENTS_LIMIT = 5;
export const MAX_INSPECT_EVENTS_LIMIT = 25;

const nonBlankSessionIdSchema = z.string().min(1, 'sessionId must not be blank.');
const nonBlankContentSchema = z.string().refine((value) => value.trim().length > 0, 'content must not be blank.');
const isoTimestampSchema = z
  .string()
  .refine((value) => !Number.isNaN(new Date(value).getTime()), 'createdAt must be a valid ISO timestamp.');
const inspectEventsLimitSchema = z
  .number()
  .refine((value) => Number.isInteger(value), 'limit must be an integer.')
  .min(1, 'limit must be at least 1.')
  .max(MAX_INSPECT_EVENTS_LIMIT, `limit must be at most ${MAX_INSPECT_EVENTS_LIMIT}.`);

export const selfStateSchema = z
  .object({
    verbosityTrend: z.enum(['unknown', 'stable', 'increasing', 'decreasing']),
    repetitionLevel: z.enum(['unknown', 'low', 'medium', 'high']),
    externalStimulusDebt: z.enum(['low', 'medium', 'high']),
  })
  .strict();

export const sensorRunRecordSchema = z
  .object({
    sensorId: z.string(),
    observedAt: z.string(),
  })
  .strict();

export const workspaceSnapshotSchema = z
  .object({
    changedFiles: z.array(z.string()),
    untrackedFiles: z.array(z.string()),
    lastObservedAt: z.string().nullable(),
  })
  .strict();

export const dailyCompressionStateSchema = z
  .object({
    lastCompressedLocalDay: z.string().nullable(),
    lastCompressedAt: z.string().nullable(),
    lastDigestRelativePath: z.string().nullable(),
  })
  .strict();

export const runtimeStateSchema = z
  .object({
    lastTickAt: z.string().nullable(),
    tickCount: z.number(),
    activeTopic: z.string(),
    recentNodes: z.array(z.string()),
    recentSensorRuns: z.array(sensorRunRecordSchema),
    workspaceSnapshot: workspaceSnapshotSchema.optional(),
    dailyCompression: dailyCompressionStateSchema.optional(),
    selfState: selfStateSchema,
  })
  .strict();

export const contextPacketStimulusSchema = z
  .object({
    nodeId: z.string(),
    title: z.string(),
    costTier: z.enum(['instant', 'medium', 'external']),
    stimulus: z.string(),
  })
  .strict();

export const contextPacketSummarySchema = z
  .object({
    tickCount: z.number(),
    activeTopic: z.string(),
    recentNodeIds: z.array(z.string()),
    dialogueCount: z.number(),
  })
  .strict();

export const contextPacketSchema = z
  .object({
    sessionId: z.string(),
    eventAt: z.string(),
    recentStimuli: z.array(contextPacketStimulusSchema),
    reflection: z.string(),
    question: z.string().nullable(),
    summary: contextPacketSummarySchema,
  })
  .strict();

export const tickEventStimulusSchema = z
  .object({
    nodeId: z.string(),
    title: z.string(),
    sensorId: z.string(),
    costTier: z.enum(['instant', 'medium', 'external']),
    stimulus: z.string(),
    rawValue: z.string(),
  })
  .strict();

export const tickEventSchema = z
  .object({
    type: z.literal('tick'),
    at: z.string(),
    chosenNodeIds: z.array(z.string()),
    stimuli: z.array(tickEventStimulusSchema),
    reflection: z.string(),
    question: z.string().nullable(),
    state: runtimeStateSchema,
  })
  .strict();

export const prepareToolInputSchema = z
  .object({
    sessionId: nonBlankSessionIdSchema,
  })
  .strict();

export const prepareToolOutputSchema = z
  .object({
    sessionId: z.string(),
    hasContext: z.boolean(),
    packet: contextPacketSchema.nullable(),
    summary: contextPacketSummarySchema,
  })
  .strict();

export const commitToolInputSchema = z
  .object({
    sessionId: nonBlankSessionIdSchema,
    role: z.enum(['user', 'assistant']),
    content: nonBlankContentSchema,
    createdAt: isoTimestampSchema.optional(),
  })
  .strict();

export const commitToolOutputSchema = contextPacketSchema;

export const inspectStateToolInputSchema = z
  .object({
    sessionId: nonBlankSessionIdSchema,
    target: z.literal('state'),
  })
  .strict();

export const inspectEventsToolInputSchema = z
  .object({
    sessionId: nonBlankSessionIdSchema,
    target: z.literal('events'),
    limit: inspectEventsLimitSchema.optional(),
  })
  .strict();

export const inspectToolInputSchema = z
  .object({
    sessionId: nonBlankSessionIdSchema,
    target: z.enum(['state', 'events']),
    limit: inspectEventsLimitSchema.optional(),
  })
  .strict();

export const inspectStateToolOutputSchema = z
  .object({
    sessionId: z.string(),
    target: z.literal('state'),
    state: runtimeStateSchema,
  })
  .strict();

export const inspectEventsToolOutputSchema = z
  .object({
    sessionId: z.string(),
    target: z.literal('events'),
    limit: inspectEventsLimitSchema,
    events: z.array(tickEventSchema),
  })
  .strict();

export const inspectToolOutputSchema = z.discriminatedUnion('target', [inspectStateToolOutputSchema, inspectEventsToolOutputSchema]);

export type PrepareToolInput = z.infer<typeof prepareToolInputSchema>;
export type PrepareToolOutput = z.infer<typeof prepareToolOutputSchema>;
export type CommitToolInput = z.infer<typeof commitToolInputSchema>;
export type CommitToolOutput = z.infer<typeof commitToolOutputSchema>;
export type InspectToolInput = z.infer<typeof inspectToolInputSchema>;
export type InspectToolOutput = z.infer<typeof inspectToolOutputSchema>;
