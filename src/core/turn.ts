import { runTickForSession } from './loop.js';
import { getRuntimePaths, validateSessionId } from './paths.js';
import type { ContextPacket, TickEvent, VisibleTurnInput, VisibleTurnRole } from './types.js';
import { appendDialogueMessage, loadDialogue } from '../storage/dialogue-store.js';
import { loadState } from '../storage/state-store.js';

export type RunSessionTurnOptions = {
  rootDir?: string;
  now?: Date;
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

function toContextPacket(sessionId: string, dialogueCount: number, event: TickEvent): ContextPacket {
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
    summary: {
      tickCount: event.state.tickCount,
      activeTopic: event.state.activeTopic,
      recentNodeIds: event.chosenNodeIds,
      dialogueCount,
    },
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
