import assert from 'node:assert/strict';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import { observeWorkspaceChange } from '../src/sensors/workspace-change.sensor.js';
import type { RuntimeContext, RuntimeState } from '../src/core/types.js';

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
      lastObservedAt: '2026-03-28T00:00:00.000Z',
    },
    selfState: {
      verbosityTrend: 'stable',
      repetitionLevel: 'low',
      externalStimulusDebt: 'low',
    },
    ...overrides,
  };
}

function createContext(stateOverrides: Partial<RuntimeState> = {}): RuntimeContext {
  return {
    now: new Date('2026-03-28T00:10:00.000Z'),
    paths: getRuntimePaths('workspace-sensor-test', { rootDir: '/tmp/neuro-mem-workspace-sensor' }),
    state: createState(stateOverrides),
    dialogue: [],
  };
}

test('observeWorkspaceChange promotes meaningful deltas and suppresses runtime/editor noise', async () => {
  const observation = await observeWorkspaceChange(createContext(), {
    runGitStatus: async () => ({
      changedFiles: ['README.md', 'dist/bundle.js', 'data/sessions/alpha/events.jsonl'],
      untrackedFiles: ['src/new-medium.ts', 'node_modules/pkg/index.js', '.gsd/STATE.md'],
    }),
    scanFilesystem: async () => ['scripts/fresh-check.mjs', 'tmp/cache.tmp'],
  });

  assert.equal(observation.usedFilesystemFallback, false);
  assert.deepEqual(observation.snapshot.changedFiles, ['README.md', 'scripts/fresh-check.mjs']);
  assert.deepEqual(observation.snapshot.untrackedFiles, ['src/new-medium.ts']);
  assert.equal(observation.digest, 'tracked=2; untracked=1; paths=README.md, scripts/fresh-check.mjs, src/new-medium.ts');
});

test('observeWorkspaceChange returns no digest for a clean repo', async () => {
  const observation = await observeWorkspaceChange(createContext(), {
    runGitStatus: async () => ({
      changedFiles: [],
      untrackedFiles: [],
    }),
    scanFilesystem: async () => [],
  });

  assert.equal(observation.digest, null);
  assert.deepEqual(observation.snapshot.changedFiles, []);
  assert.deepEqual(observation.snapshot.untrackedFiles, []);
});

test('observeWorkspaceChange returns no digest when the normalized snapshot has not changed', async () => {
  const observation = await observeWorkspaceChange(createContext({
    workspaceSnapshot: {
      changedFiles: ['README.md'],
      untrackedFiles: ['src/new-medium.ts'],
      lastObservedAt: '2026-03-28T00:00:00.000Z',
    },
  }), {
    runGitStatus: async () => ({
      changedFiles: ['README.md'],
      untrackedFiles: ['src/new-medium.ts'],
    }),
    scanFilesystem: async () => [],
  });

  assert.equal(observation.digest, null);
  assert.deepEqual(observation.snapshot.changedFiles, ['README.md']);
  assert.deepEqual(observation.snapshot.untrackedFiles, ['src/new-medium.ts']);
});

test('observeWorkspaceChange falls back to filesystem-only detection when git status fails', async () => {
  const observation = await observeWorkspaceChange(createContext(), {
    runGitStatus: async () => {
      throw new Error('git unavailable');
    },
    scanFilesystem: async () => ['README.md', 'node_modules/pkg.json', 'data/sessions/alpha/state.json', 'src/core/loop.ts'],
  });

  assert.equal(observation.usedFilesystemFallback, true);
  assert.deepEqual(observation.snapshot.changedFiles, ['README.md', 'src/core/loop.ts']);
  assert.deepEqual(observation.snapshot.untrackedFiles, []);
  assert.equal(observation.digest, 'tracked=2; untracked=0; paths=README.md, src/core/loop.ts');
});

test('observeWorkspaceChange keeps the digest bounded to counts plus the first three representative paths', async () => {
  const observation = await observeWorkspaceChange(createContext(), {
    runGitStatus: async () => ({
      changedFiles: ['README.md', 'scripts/a.mjs', 'src/a.ts', 'src/b.ts'],
      untrackedFiles: ['data/memories/x.md'],
    }),
    scanFilesystem: async () => [],
  });

  assert.equal(observation.digest, 'tracked=4; untracked=1; paths=README.md, scripts/a.mjs, src/a.ts');
});
