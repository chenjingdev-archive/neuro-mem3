import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const builtLoopEntrypoint = path.join(repoRoot, 'dist', 'core', 'loop.js');
const builtPathsEntrypoint = path.join(repoRoot, 'dist', 'core', 'paths.js');

function runGit(rootDir, args) {
  const result = spawnSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
  });

  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout).trim()}`);
  }
}

function createState(overrides = {}) {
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

async function createTempRepo() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-workspace-live-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');

  runGit(rootDir, ['init']);
  runGit(rootDir, ['config', 'user.email', 'neuro-mem@example.com']);
  runGit(rootDir, ['config', 'user.name', 'Neuro Mem Verifier']);
  runGit(rootDir, ['add', '.']);
  runGit(rootDir, ['commit', '-m', 'baseline']);

  return rootDir;
}

async function readJson(filePath, label) {
  const raw = await readFile(filePath, 'utf8');
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${label} at ${filePath} is not valid JSON.`);
  }
}

await Promise.all([
  accessMaybe(builtLoopEntrypoint, 'dist/core/loop.js'),
  accessMaybe(builtPathsEntrypoint, 'dist/core/paths.js'),
]);

async function accessMaybe(filePath, label) {
  try {
    await import('node:fs/promises').then(({ access }) => access(filePath));
  } catch {
    throw new Error(`Missing built entrypoint at ${path.relative(repoRoot, filePath)}. Run pnpm run build first.`);
  }
}

const { runTickForSession } = await import(pathToFileURL(builtLoopEntrypoint).href);
const { getRuntimePaths } = await import(pathToFileURL(builtPathsEntrypoint).href);

const fixtureRoots = [];
let success = false;

try {
  const positiveRoot = await createTempRepo();
  fixtureRoots.push(positiveRoot);
  await writeFile(path.join(positiveRoot, 'README.md'), '# meaningful delta\n', 'utf8');

  const positivePaths = getRuntimePaths('verify-workspace-positive', { rootDir: positiveRoot });
  const positiveEvent = await runTickForSession({
    paths: positivePaths,
    state: createState(),
    dialogue: [],
    now: new Date(),
  });
  const positiveState = await readJson(positivePaths.stateFile, 'positive state');
  const workspaceStimulus = positiveEvent.stimuli.find((stimulus) => stimulus.nodeId === 'workspace-change');

  assert.ok(workspaceStimulus, 'Expected a meaningful repo delta to emit workspace-change.');
  assert.match(workspaceStimulus.stimulus, /^작업공간 변화 감지: /);
  assert.ok(workspaceStimulus.rawValue.includes('README.md'));
  assert.ok(!workspaceStimulus.rawValue.includes('data/sessions/'));
  assert.ok(positiveEvent.chosenNodeIds.includes('workspace-change'));
  assert.ok([
    ...(positiveState.workspaceSnapshot?.changedFiles ?? []),
    ...(positiveState.workspaceSnapshot?.untrackedFiles ?? []),
  ].includes('README.md'));

  const noiseRoot = await createTempRepo();
  fixtureRoots.push(noiseRoot);
  const noisePaths = getRuntimePaths('verify-workspace-noise', { rootDir: noiseRoot });
  const firstNow = new Date();
  const firstEvent = await runTickForSession({
    paths: noisePaths,
    state: createState(),
    dialogue: [],
    now: firstNow,
  });
  const firstState = await readJson(noisePaths.stateFile, 'noise baseline state');
  assert.ok(!firstEvent.chosenNodeIds.includes('workspace-change'));

  const ignoredNoiseFile = path.join(noiseRoot, 'data', 'sessions', 'foreign-session', 'events.jsonl');
  await mkdir(path.dirname(ignoredNoiseFile), { recursive: true });
  await writeFile(ignoredNoiseFile, '{"type":"tick"}\n', 'utf8');

  const secondEvent = await runTickForSession({
    paths: noisePaths,
    state: {
      ...firstState,
      recentNodes: [],
      recentSensorRuns: [],
    },
    dialogue: [],
    now: new Date(firstNow.getTime() + 15 * 60 * 1000),
  });
  const secondState = await readJson(noisePaths.stateFile, 'noise follow-up state');

  assert.ok(!secondEvent.chosenNodeIds.includes('workspace-change'));
  assert.ok(!secondEvent.stimuli.some((stimulus) => stimulus.nodeId === 'workspace-change'));
  assert.deepEqual(secondState.workspaceSnapshot?.changedFiles ?? [], []);
  assert.deepEqual(secondState.workspaceSnapshot?.untrackedFiles ?? [], []);

  success = true;
  console.log('Verified a meaningful workspace delta emits one bounded workspace-change stimulus while ignored data/sessions churn stays silent in a temp git repo.');
} finally {
  if (success) {
    for (const rootDir of fixtureRoots) {
      await rm(rootDir, { recursive: true, force: true });
    }
  } else {
    for (const rootDir of fixtureRoots) {
      console.error(`Preserved failing workspace-change fixtures at ${rootDir}.`);
    }
  }
}
