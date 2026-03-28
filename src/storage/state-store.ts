import { readFile, writeFile } from 'node:fs/promises';
import type { RuntimePaths, RuntimeState } from '../core/types.js';

const defaultState: RuntimeState = {
  lastTickAt: null,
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
    verbosityTrend: 'unknown',
    repetitionLevel: 'unknown',
    externalStimulusDebt: 'low',
  },
};

export async function loadState(paths: RuntimePaths): Promise<RuntimeState> {
  try {
    const raw = await readFile(paths.stateFile, 'utf8');
    return JSON.parse(raw) as RuntimeState;
  } catch {
    return defaultState;
  }
}

export async function saveState(paths: RuntimePaths, state: RuntimeState): Promise<void> {
  await writeFile(paths.stateFile, JSON.stringify(state, null, 2) + '\n', 'utf8');
}
