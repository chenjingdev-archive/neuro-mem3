import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const builtLoopEntrypoint = path.join(repoRoot, 'dist', 'core', 'loop.js');
const builtPathsEntrypoint = path.join(repoRoot, 'dist', 'core', 'paths.js');

function createState(overrides = {}) {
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

async function createFixtureRoot(memoryFiles = {}) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-memory-fragment-runtime-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');

  for (const [name, content] of Object.entries(memoryFiles)) {
    await writeFile(path.join(rootDir, 'data', 'memories', name), content, 'utf8');
  }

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

async function readJsonLines(filePath, label) {
  const raw = await readFile(filePath, 'utf8');
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`${label} at ${filePath} contains malformed JSONL on line ${index + 1}.`);
      }
    });
}

await access(builtLoopEntrypoint).catch(() => {
  throw new Error(`Missing built entrypoint at ${path.relative(repoRoot, builtLoopEntrypoint)}. Run pnpm run build first.`);
});
await access(builtPathsEntrypoint).catch(() => {
  throw new Error(`Missing built entrypoint at ${path.relative(repoRoot, builtPathsEntrypoint)}. Run pnpm run build first.`);
});

const { runTickForSession } = await import(pathToFileURL(builtLoopEntrypoint).href);
const { getRuntimePaths } = await import(pathToFileURL(builtPathsEntrypoint).href);

const fixtureRoots = [];
let success = false;

try {
  const positiveRoot = await createFixtureRoot({
    'topic.md': '- sensor-driven context runtime benefits from one memory fragment when the active topic starts to narrow too early.\n',
    'noise.md': '- grocery reminder with no overlap should stay behind the topical fragment.\n',
  });
  fixtureRoots.push(positiveRoot);

  const positivePaths = getRuntimePaths('verify-memory-fragment-positive', { rootDir: positiveRoot });
  const positiveEvent = await runTickForSession({
    paths: positivePaths,
    state: createState(),
    dialogue: [],
    now: new Date('2026-03-28T00:02:00.000Z'),
  });

  const positiveState = await readJson(positivePaths.stateFile, 'positive state');
  const positiveEvents = await readJsonLines(positivePaths.eventsFile, 'positive event log');
  const fragmentStimulus = positiveEvent.stimuli.find((stimulus) => stimulus.nodeId === 'memory-fragment');

  assert.ok(fragmentStimulus, 'Expected a positive session to emit memory-fragment.');
  assert.equal(fragmentStimulus.sensorId, 'memory-fragment');
  assert.equal(fragmentStimulus.costTier, 'medium');
  assert.match(fragmentStimulus.stimulus, /^기억의 파편: /);
  assert.ok(fragmentStimulus.rawValue.length <= 140, 'Expected bounded memory-fragment rawValue length.');
  assert.ok(positiveEvent.chosenNodeIds.includes('memory-fragment'));
  assert.ok(positiveState.recentNodes.includes('memory-fragment'));
  assert.ok(positiveState.recentSensorRuns.some((record) => record.sensorId === 'memory-fragment'));
  assert.ok(positiveEvents.at(-1)?.chosenNodeIds.includes('memory-fragment'));

  const fallbackRoot = await createFixtureRoot({
    'topic.md': '- sensor-driven context runtime benefits from one memory fragment when the active topic starts to narrow too early.\n',
  });
  fixtureRoots.push(fallbackRoot);

  const fallbackPaths = getRuntimePaths('verify-memory-fragment-fallback', { rootDir: fallbackRoot });
  const fallbackEvent = await runTickForSession({
    paths: fallbackPaths,
    state: createState({ activeTopic: '  ' }),
    dialogue: [],
    now: new Date('2026-03-28T00:02:00.000Z'),
  });
  const fallbackState = await readJson(fallbackPaths.stateFile, 'fallback state');

  assert.deepEqual(fallbackEvent.chosenNodeIds, ['time', 'recent-dialogue', 'introspection']);
  assert.ok(!fallbackEvent.stimuli.some((stimulus) => stimulus.nodeId === 'memory-fragment'));
  assert.ok(fallbackEvent.stimuli.every((stimulus) => stimulus.costTier === 'instant'));
  assert.ok(!fallbackState.recentNodes.includes('memory-fragment'));
  assert.ok(!fallbackState.recentSensorRuns.some((record) => record.sensorId === 'memory-fragment'));

  success = true;
  console.log(
    'Verified a bounded memory-fragment emission in a matching temp-root session and an unchanged instant-only fallback when the topic signal is weak.',
  );
} finally {
  if (success) {
    for (const rootDir of fixtureRoots) {
      await rm(rootDir, { recursive: true, force: true });
    }
  } else {
    for (const rootDir of fixtureRoots) {
      console.error(`Preserved failing memory-fragment fixtures at ${rootDir}.`);
    }
  }
}
