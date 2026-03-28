import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { runTickForSession } from '../src/core/loop.js';
import { getRuntimePaths } from '../src/core/paths.js';
import type { RuntimeState } from '../src/core/types.js';
import { loadState } from '../src/storage/state-store.js';

function runGit(rootDir: string, args: string[]): void {
  const result = spawnSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
  });

  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout).trim()}`);
  }
}

async function createTempRepo(): Promise<string> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-workspace-runtime-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');

  runGit(rootDir, ['init']);
  runGit(rootDir, ['config', 'user.email', 'neuro-mem@example.com']);
  runGit(rootDir, ['config', 'user.name', 'Neuro Mem Tests']);
  runGit(rootDir, ['add', '.']);
  runGit(rootDir, ['commit', '-m', 'baseline']);

  return rootDir;
}

function createState(overrides: Partial<RuntimeState> = {}): RuntimeState {
  return {
    lastTickAt: '2026-03-28T00:00:00.000Z',
    tickCount: 0,
    activeTopic: '  ',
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

test('runTickForSession can emit workspace-change for a meaningful repo delta and then stay quiet until the snapshot changes', async (t) => {
  const rootDir = await createTempRepo();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  await writeFile(path.join(rootDir, 'README.md'), '# meaningful delta\n', 'utf8');

  const paths = getRuntimePaths('workspace-runtime-positive', { rootDir });
  const firstNow = new Date();
  const firstEvent = await runTickForSession({
    paths,
    state: createState(),
    dialogue: [],
    now: firstNow,
  });
  const firstState = await loadState(paths);
  const workspaceStimulus = firstEvent.stimuli.find((stimulus) => stimulus.nodeId === 'workspace-change');
  const firstObservedPaths = [
    ...(firstState.workspaceSnapshot?.changedFiles ?? []),
    ...(firstState.workspaceSnapshot?.untrackedFiles ?? []),
  ];

  assert.ok(workspaceStimulus, 'expected a workspace-change stimulus for the meaningful repo delta');
  assert.equal(workspaceStimulus?.costTier, 'medium');
  assert.match(workspaceStimulus?.stimulus ?? '', /^작업공간 변화 감지: /);
  assert.ok(firstEvent.chosenNodeIds.includes('workspace-change'));
  assert.ok(firstObservedPaths.includes('README.md'));

  const quietState = {
    ...firstState,
    recentNodes: [],
    recentSensorRuns: [],
  };
  const secondNow = new Date(firstNow.getTime() + 15 * 60 * 1000);
  const secondEvent = await runTickForSession({
    paths,
    state: quietState,
    dialogue: [],
    now: secondNow,
  });
  const secondState = await loadState(paths);

  assert.ok(!secondEvent.chosenNodeIds.includes('workspace-change'));
  assert.ok(!secondEvent.stimuli.some((stimulus) => stimulus.nodeId === 'workspace-change'));
  assert.deepEqual(secondState.workspaceSnapshot?.untrackedFiles, ['README.md']);
  assert.notEqual(secondState.workspaceSnapshot?.lastObservedAt, firstState.workspaceSnapshot?.lastObservedAt);
});

test('runTickForSession does not treat ignored runtime self-writes under data/sessions as workspace changes', async (t) => {
  const rootDir = await createTempRepo();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('workspace-runtime-noise', { rootDir });
  const firstNow = new Date();
  const firstEvent = await runTickForSession({
    paths,
    state: createState(),
    dialogue: [],
    now: firstNow,
  });
  const firstState = await loadState(paths);

  assert.ok(!firstEvent.chosenNodeIds.includes('workspace-change'));
  assert.ok(!firstEvent.stimuli.some((stimulus) => stimulus.nodeId === 'workspace-change'));

  const noiseFile = path.join(rootDir, 'data', 'sessions', 'foreign-session', 'events.jsonl');
  await mkdir(path.dirname(noiseFile), { recursive: true });
  await writeFile(noiseFile, '{"type":"tick"}\n', 'utf8');

  const quietState = {
    ...firstState,
    recentNodes: [],
    recentSensorRuns: [],
  };
  const secondNow = new Date(firstNow.getTime() + 15 * 60 * 1000);
  const secondEvent = await runTickForSession({
    paths,
    state: quietState,
    dialogue: [],
    now: secondNow,
  });
  const secondState = await loadState(paths);
  const gitStatus = spawnSync('git', ['status', '--short', '--untracked-files=normal'], {
    cwd: rootDir,
    encoding: 'utf8',
  });

  assert.match(gitStatus.stdout, /\?\? data\/sessions\//);
  assert.ok(!secondEvent.chosenNodeIds.includes('workspace-change'));
  assert.ok(!secondEvent.stimuli.some((stimulus) => stimulus.nodeId === 'workspace-change'));
  assert.deepEqual(secondState.workspaceSnapshot?.changedFiles ?? [], []);
  assert.deepEqual(secondState.workspaceSnapshot?.untrackedFiles ?? [], []);
  assert.notEqual(secondState.workspaceSnapshot?.lastObservedAt, firstState.workspaceSnapshot?.lastObservedAt);

  const storedEvents = (await readFile(paths.eventsFile, 'utf8'))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.ok(storedEvents.every((event) => !event.chosenNodeIds.includes('workspace-change')));
  assert.ok(storedEvents.every((event) => !event.stimuli.some((stimulus: { nodeId: string }) => stimulus.nodeId === 'workspace-change')));
});
