import { chooseNodes } from './scheduler.js';
import { getRuntimePaths } from './paths.js';
import { nodeRegistry } from '../nodes/registry.js';
import { loadDialogue } from '../storage/dialogue-store.js';
import { appendEvent } from '../storage/event-log.js';
import { loadState, saveState } from '../storage/state-store.js';
import { buildReflection } from '../reflection/reflect.js';
import type { DialogueMessage, RuntimeContext, RuntimePaths, RuntimeState, StimulusResult, TickEvent } from './types.js';

export type RunTickForSessionInput = {
  paths: RuntimePaths;
  state: RuntimeState;
  dialogue: DialogueMessage[];
  now?: Date;
};

function nextState(previous: RuntimeState, chosenNodeIds: string[], reflection: string, now: Date): RuntimeState {
  const verbosityTrend = reflection.length > 180 ? 'increasing' : reflection.length > 80 ? 'stable' : 'decreasing';
  const repetitionLevel = chosenNodeIds.includes('recent-dialogue') ? 'medium' : previous.selfState.repetitionLevel;

  return {
    lastTickAt: now.toISOString(),
    tickCount: previous.tickCount + 1,
    activeTopic: previous.activeTopic,
    recentNodes: chosenNodeIds,
    recentSensorRuns: previous.recentSensorRuns,
    workspaceSnapshot: previous.workspaceSnapshot,
    selfState: {
      verbosityTrend,
      repetitionLevel,
      externalStimulusDebt: previous.selfState.externalStimulusDebt,
    },
  };
}

export async function runTickForSession({
  paths,
  state,
  dialogue,
  now = new Date(),
}: RunTickForSessionInput): Promise<TickEvent> {
  const context: RuntimeContext = {
    now,
    paths,
    state,
    dialogue,
  };

  const nodes = chooseNodes(nodeRegistry, context);
  const stimuli: StimulusResult[] = [];

  for (const node of nodes) {
    const sensorResult = await node.sensor.get(context);
    stimuli.push({
      nodeId: node.id,
      title: node.title,
      sensorId: sensorResult.sensorId,
      costTier: node.sensor.costTier,
      rawValue: sensorResult.value,
      stimulus: node.buildStimulus(sensorResult, context),
    });
  }

  const { reflection, question } = buildReflection(stimuli, context);
  const updatedState = nextState(state, nodes.map((node) => node.id), reflection, now);

  await saveState(paths, updatedState);

  const event: TickEvent = {
    type: 'tick',
    at: now.toISOString(),
    chosenNodeIds: nodes.map((node) => node.id),
    stimuli,
    reflection,
    question,
    state: updatedState,
  };

  await appendEvent(paths, event);
  return event;
}

export async function runTick(sessionId?: string): Promise<TickEvent> {
  const paths = getRuntimePaths(sessionId);
  const [state, dialogue] = await Promise.all([loadState(paths), loadDialogue(paths)]);
  return runTickForSession({ paths, state, dialogue });
}
