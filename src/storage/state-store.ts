import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimePaths, RuntimeState } from '../core/types.js';

function createDefaultState(): RuntimeState {
  return {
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
    dailyCompression: {
      lastCompressedLocalDay: null,
      lastCompressedAt: null,
      lastDigestRelativePath: null,
    },
    selfState: {
      verbosityTrend: 'unknown',
      repetitionLevel: 'unknown',
      externalStimulusDebt: 'low',
    },
  };
}

async function ensureParentDirectory(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

export async function loadState(paths: RuntimePaths): Promise<RuntimeState> {
  try {
    const raw = await readFile(paths.stateFile, 'utf8');
    return JSON.parse(raw) as RuntimeState;
  } catch {
    return createDefaultState();
  }
}

export async function saveState(paths: RuntimePaths, state: RuntimeState): Promise<void> {
  await ensureParentDirectory(paths.stateFile);
  await writeFile(paths.stateFile, JSON.stringify(state, null, 2) + '\n', 'utf8');
}
