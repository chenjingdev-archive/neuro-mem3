import { chooseNodes } from './scheduler.js';
import { getRuntimePaths } from './paths.js';
import { nodeRegistry } from '../nodes/registry.js';
import { loadDialogue } from '../storage/dialogue-store.js';
import { appendEvent } from '../storage/event-log.js';
import { loadState, saveState } from '../storage/state-store.js';
import { buildReflection } from '../reflection/reflect.js';
import { observeWeather } from '../sensors/weather.sensor.js';
import { observeWorkspaceChange } from '../sensors/workspace-change.sensor.js';
import type {
  DialogueMessage,
  RuntimeContext,
  RuntimePaths,
  RuntimeState,
  SensorRunRecord,
  StimulusResult,
  TickEvent,
  WorkspaceSnapshot,
} from './types.js';

export type RunTickForSessionInput = {
  paths: RuntimePaths;
  state: RuntimeState;
  dialogue: DialogueMessage[];
  now?: Date;
};

function nextRecentSensorRuns(previous: SensorRunRecord[], sensorIds: string[], now: Date): SensorRunRecord[] {
  const newRecords = sensorIds.map((sensorId) => ({
    sensorId,
    observedAt: now.toISOString(),
  }));

  return [...previous, ...newRecords].slice(-20);
}

function nextExternalStimulusDebt(previous: RuntimeState['selfState']['externalStimulusDebt'], stimuli: StimulusResult[]): RuntimeState['selfState']['externalStimulusDebt'] {
  if (stimuli.some((stimulus) => stimulus.costTier === 'external' || stimulus.costTier === 'medium')) {
    return 'low';
  }

  if (stimuli.some((stimulus) => stimulus.nodeId === 'silence')) {
    return previous === 'high' ? 'high' : 'medium';
  }

  return previous === 'low' ? 'medium' : 'high';
}

function nextState(
  previous: RuntimeState,
  chosenNodeIds: string[],
  attemptedSensorIds: string[],
  reflection: string,
  now: Date,
  workspaceSnapshot: WorkspaceSnapshot | undefined,
  stimuli: StimulusResult[],
): RuntimeState {
  const verbosityTrend = reflection.length > 180 ? 'increasing' : reflection.length > 80 ? 'stable' : 'decreasing';
  const repetitionLevel = chosenNodeIds.includes('recent-dialogue') ? 'medium' : previous.selfState.repetitionLevel;

  return {
    lastTickAt: now.toISOString(),
    tickCount: previous.tickCount + 1,
    activeTopic: previous.activeTopic,
    recentNodes: chosenNodeIds,
    recentSensorRuns: nextRecentSensorRuns(previous.recentSensorRuns, attemptedSensorIds, now),
    workspaceSnapshot,
    dailyCompression: previous.dailyCompression,
    selfState: {
      verbosityTrend,
      repetitionLevel,
      externalStimulusDebt: nextExternalStimulusDebt(previous.selfState.externalStimulusDebt, stimuli),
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

  const selectedNodes = chooseNodes(nodeRegistry, context);
  const stimuli: StimulusResult[] = [];
  const emittedNodeIds: string[] = [];
  const attemptedSensorIds: string[] = [];
  let emittedExpensiveNode = false;
  let nextWorkspaceSnapshot = state.workspaceSnapshot;

  for (const node of selectedNodes) {
    if (node.sensor.costTier !== 'instant' && emittedExpensiveNode) {
      continue;
    }

    let sensorResult = null;
    let shouldRecordAttempt = true;

    if (node.id === 'workspace-change') {
      const observation = await observeWorkspaceChange(context);
      nextWorkspaceSnapshot = observation.snapshot;
      if (observation.digest) {
        sensorResult = {
          sensorId: 'workspace-change',
          observedAt: context.now.toISOString(),
          value: observation.digest,
        };
      }
    } else if (node.id === 'weather') {
      const observation = await observeWeather(context);
      shouldRecordAttempt = !['unconfigured', 'invalid-config', 'cooldown-skip'].includes(observation.status);
      if (observation.snapshot) {
        sensorResult = {
          sensorId: 'weather',
          observedAt: context.now.toISOString(),
          value: observation.snapshot.summary,
          cached: observation.status !== 'live',
        };
      }
    } else {
      sensorResult = await node.sensor.get(context);
    }

    if (shouldRecordAttempt) {
      attemptedSensorIds.push(node.sensor.id);
    }

    if (!sensorResult) {
      continue;
    }

    if (node.sensor.costTier !== 'instant') {
      emittedExpensiveNode = true;
    }

    emittedNodeIds.push(node.id);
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
  const updatedState = nextState(
    state,
    emittedNodeIds,
    attemptedSensorIds,
    reflection,
    now,
    nextWorkspaceSnapshot,
    stimuli,
  );

  await saveState(paths, updatedState);

  const event: TickEvent = {
    type: 'tick',
    at: now.toISOString(),
    chosenNodeIds: emittedNodeIds,
    stimuli,
    reflection,
    question,
    state: updatedState,
  };

  await appendEvent(paths, event);
  return event;
}

export type RunTickOptions = {
  now?: Date;
};

export async function runTick(sessionId?: string, options: RunTickOptions = {}): Promise<TickEvent> {
  const paths = getRuntimePaths(sessionId);
  const [state, dialogue] = await Promise.all([loadState(paths), loadDialogue(paths)]);
  return runTickForSession({ paths, state, dialogue, now: options.now });
}
