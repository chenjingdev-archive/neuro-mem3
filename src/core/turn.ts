import { runTickForSession } from './loop.js';
import { getRuntimePaths, validateSessionId } from './paths.js';
import type {
  ContextPacket,
  ContextPacketSummary,
  RuntimeState,
  TickEvent,
  VisibleTurnInput,
  VisibleTurnRole,
} from './types.js';
import { appendDialogueMessage, loadDialogue } from '../storage/dialogue-store.js';
import { readRecentEvents } from '../storage/event-log.js';
import { loadState } from '../storage/state-store.js';

export type RunSessionTurnOptions = {
  rootDir?: string;
  now?: Date;
};

export type PrepareSessionResult = {
  sessionId: string;
  hasContext: boolean;
  packet: ContextPacket | null;
  summary: ContextPacketSummary;
};

const supportedVisibleTurnRoles = new Set<VisibleTurnRole>(['user', 'assistant']);

function normalizeCreatedAt(createdAt: string | undefined, fallbackNow: Date): string {
  if (!createdAt) {
    return fallbackNow.toISOString();
  }

  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('createdAt must be a valid ISO timestamp.');
  }

  return parsed.toISOString();
}

function normalizeVisibleTurn(input: VisibleTurnInput, fallbackNow: Date): Required<VisibleTurnInput> {
  const sessionId = validateSessionId(input.sessionId);
  const content = input.content.trim();

  if (!supportedVisibleTurnRoles.has(input.role)) {
    throw new Error(`Unsupported visible turn role: ${input.role}`);
  }

  if (content.length === 0) {
    throw new Error('content must not be blank.');
  }

  return {
    sessionId,
    role: input.role,
    content,
    createdAt: normalizeCreatedAt(input.createdAt, fallbackNow),
  };
}

export function createContextPacketSummary(
  dialogueCount: number,
  state: RuntimeState,
  recentNodeIds: string[],
): ContextPacketSummary {
  return {
    tickCount: state.tickCount,
    activeTopic: state.activeTopic,
    recentNodeIds,
    dialogueCount,
  };
}

export function toContextPacket(sessionId: string, dialogueCount: number, event: TickEvent): ContextPacket {
  return {
    sessionId,
    eventAt: event.at,
    recentStimuli: event.stimuli.map((stimulus) => ({
      nodeId: stimulus.nodeId,
      title: stimulus.title,
      costTier: stimulus.costTier,
      stimulus: stimulus.stimulus,
    })),
    reflection: event.reflection,
    question: event.question,
    summary: createContextPacketSummary(dialogueCount, event.state, event.chosenNodeIds),
  };
}

export async function prepareSessionTurn(
  sessionId: string,
  options: RunSessionTurnOptions = {},
): Promise<PrepareSessionResult> {
  const safeSessionId = validateSessionId(sessionId);
  const paths = getRuntimePaths(safeSessionId, { rootDir: options.rootDir });
  const [state, dialogue, recentEvents] = await Promise.all([
    loadState(paths),
    loadDialogue(paths),
    readRecentEvents(paths, 1),
  ]);
  const latestEvent = recentEvents[0] ?? null;
  const summary = createContextPacketSummary(dialogue.length, state, state.recentNodes);

  if (!latestEvent) {
    return {
      sessionId: paths.sessionId,
      hasContext: false,
      packet: null,
      summary,
    };
  }

  const packet = toContextPacket(paths.sessionId, dialogue.length, latestEvent);
  return {
    sessionId: paths.sessionId,
    hasContext: true,
    packet,
    summary: packet.summary,
  };
}

export async function runSessionTurn(
  input: VisibleTurnInput,
  options: RunSessionTurnOptions = {},
): Promise<ContextPacket> {
  const now = options.now ?? new Date();
  const turn = normalizeVisibleTurn(input, now);
  const paths = getRuntimePaths(turn.sessionId, { rootDir: options.rootDir });

  await appendDialogueMessage(paths, {
    role: turn.role,
    content: turn.content,
    createdAt: turn.createdAt,
  });

  const [state, dialogue] = await Promise.all([loadState(paths), loadDialogue(paths)]);
  const event = await runTickForSession({
    paths,
    state,
    dialogue,
    now,
  });

  return toContextPacket(paths.sessionId, dialogue.length, event);
}
