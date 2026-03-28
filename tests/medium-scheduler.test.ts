import assert from 'node:assert/strict';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import { chooseNodes } from '../src/core/scheduler.js';
import type { NodeDefinition, RuntimeContext, RuntimeState, SensorDefinition } from '../src/core/types.js';

function createSensor(id: string, costTier: SensorDefinition['costTier'], minIntervalMinutes: number): SensorDefinition {
  return {
    id,
    costTier,
    minIntervalMinutes,
    cacheable: false,
    get: async () => ({
      sensorId: id,
      observedAt: '2026-03-28T00:00:00.000Z',
      value: id,
    }),
  };
}

function createNode(id: string, costTier: SensorDefinition['costTier'], minIntervalMinutes = 1): NodeDefinition {
  return {
    id,
    title: id,
    description: `${id} test node`,
    sensor: createSensor(`${id}-sensor`, costTier, minIntervalMinutes),
    buildStimulus: (result) => result.value,
  };
}

const registry: NodeDefinition[] = [
  createNode('time', 'instant', 3),
  createNode('recent-dialogue', 'instant', 1),
  createNode('random-word', 'instant', 1),
  createNode('introspection', 'instant', 1),
  createNode('memory-fragment', 'medium', 15),
  createNode('silence', 'instant', 1),
];

function createState(overrides: Partial<RuntimeState> = {}): RuntimeState {
  return {
    lastTickAt: '2026-03-28T00:00:00.000Z',
    tickCount: 0,
    activeTopic: 'sensor-driven context runtime',
    recentNodes: [],
    recentSensorRuns: [],
    workspaceSnapshot: {
      changedFiles: [],
      untrackedFiles: [],
      lastObservedAt: null,
    },
    selfState: {
      verbosityTrend: 'stable',
      repetitionLevel: 'low',
      externalStimulusDebt: 'low',
    },
    ...overrides,
  };
}

function createContext(stateOverrides: Partial<RuntimeState> = {}, now = '2026-03-28T00:02:00.000Z'): RuntimeContext {
  return {
    now: new Date(now),
    paths: getRuntimePaths('scheduler-test', { rootDir: '/tmp/neuro-mem-medium-scheduler' }),
    state: createState(stateOverrides),
    dialogue: [],
  };
}

test('sub-minute guard still returns only silence even when a medium node would otherwise be eligible', () => {
  const context = createContext(
    {
      activeTopic: 'durable topic',
      lastTickAt: '2026-03-28T00:01:45.000Z',
    },
    '2026-03-28T00:02:00.000Z',
  );

  const selected = chooseNodes(registry, context).map((node) => node.id);
  assert.deepEqual(selected, ['silence']);
});

test('weak active topics skip medium nodes and preserve the existing instant branch', () => {
  const context = createContext({ activeTopic: '  ' });

  const selected = chooseNodes(registry, context).map((node) => node.id);
  assert.deepEqual(selected, ['time', 'recent-dialogue', 'introspection']);
});

test('recently repeated medium nodes are skipped even when topic signal is strong', () => {
  const context = createContext({ recentNodes: ['memory-fragment'] });

  const selected = chooseNodes(registry, context).map((node) => node.id);
  assert.deepEqual(selected, ['time', 'recent-dialogue', 'introspection']);
});

test('recent sensor runs enforce medium-node minimum intervals', () => {
  const context = createContext({
    recentSensorRuns: [
      {
        sensorId: 'memory-fragment-sensor',
        observedAt: '2026-03-28T00:55:00.000Z',
      },
    ],
  }, '2026-03-28T01:00:00.000Z');

  const selected = chooseNodes(registry, context).map((node) => node.id);
  assert.deepEqual(selected, ['time', 'recent-dialogue', 'introspection']);
});

test('eligible medium nodes can join the current instant selection without changing its base branch', () => {
  const context = createContext();

  const selected = chooseNodes(registry, context).map((node) => node.id);
  assert.deepEqual(selected, ['time', 'recent-dialogue', 'introspection', 'memory-fragment']);
});
