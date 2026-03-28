import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const builtCliEntrypoint = path.join(repoRoot, 'dist', 'cli.js');
const builtPathsEntrypoint = path.join(repoRoot, 'dist', 'core', 'paths.js');
const builtStateStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'state-store.js');
const builtEventLogEntrypoint = path.join(repoRoot, 'dist', 'storage', 'event-log.js');
const builtDialogueStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'dialogue-store.js');

await Promise.all([
  access(builtCliEntrypoint),
  access(builtPathsEntrypoint),
  access(builtStateStoreEntrypoint),
  access(builtEventLogEntrypoint),
  access(builtDialogueStoreEntrypoint),
]).catch((error) => {
  throw new Error(`Missing built daily-compression runtime entrypoint. Run pnpm run build first. ${error instanceof Error ? error.message : String(error)}`);
});

const { getRuntimePaths } = await import(pathToFileURL(builtPathsEntrypoint).href);
const { saveState } = await import(pathToFileURL(builtStateStoreEntrypoint).href);
const { appendEvent } = await import(pathToFileURL(builtEventLogEntrypoint).href);
const { appendDialogueMessage } = await import(pathToFileURL(builtDialogueStoreEntrypoint).href);

function createState(overrides = {}) {
  return {
    lastTickAt: '2026-03-28T00:00:00.000Z',
    tickCount: 1,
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
      verbosityTrend: 'stable',
      repetitionLevel: 'low',
      externalStimulusDebt: 'low',
    },
    ...overrides,
  };
}

function createEvent() {
  const state = createState();
  return {
    type: 'tick',
    at: '2026-03-28T01:00:00.000Z',
    chosenNodeIds: ['time', 'recent-dialogue', 'memory-fragment'],
    stimuli: [
      {
        nodeId: 'memory-fragment',
        title: '기억파편',
        sensorId: 'memory-fragment',
        costTier: 'medium',
        rawValue: 'sensor-driven context runtime benefits from one retained fragment.',
        stimulus: '기억의 파편: sensor-driven context runtime benefits from one retained fragment.',
      },
    ],
    reflection: '현재 루프는 retained fragment와 recent dialogue를 함께 비춘다.',
    question: '현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?',
    state,
  };
}

async function createTempRoot() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-daily-compression-runtime-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');
  return rootDir;
}

async function seedSession(rootDir, sessionId) {
  const paths = getRuntimePaths(sessionId, { rootDir });
  await saveState(paths, createState());
  await appendEvent(paths, createEvent());
  await appendDialogueMessage(paths, {
    role: 'user',
    content: 'visible turn for compress retain retrieve proof',
    createdAt: '2026-03-28T00:59:00.000Z',
  });
  return paths;
}

function runCli(rootDir, now, args) {
  const result = spawnSync('node', [builtCliEntrypoint, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      NEURO_MEM_ROOT_DIR: rootDir,
      NEURO_MEM_NOW: now,
      TZ: 'Asia/Seoul',
    },
  });

  if (result.status !== 0) {
    throw new Error(`CLI ${args.join(' ')} failed: ${(result.stderr || result.stdout).trim()}`);
  }

  return JSON.parse(result.stdout);
}

const fixtureRoots = [];
let success = false;

try {
  const rootDir = await createTempRoot();
  fixtureRoots.push(rootDir);

  await seedSession(rootDir, 'alpha');
  await saveState(getRuntimePaths('beta', { rootDir }), createState());

  const firstCompress = runCli(rootDir, '2026-03-28T01:00:00.000Z', ['compress', '--session', 'alpha']);
  const secondCompress = runCli(rootDir, '2026-03-28T10:00:00.000Z', ['compress', '--session', 'alpha']);
  const alphaTick = runCli(rootDir, '2026-03-28T02:40:00.000Z', ['tick', '--session', 'alpha']);
  const betaTick = runCli(rootDir, '2026-03-28T02:40:00.000Z', ['tick', '--session', 'beta']);

  assert.equal(firstCompress.written, true);
  assert.equal(firstCompress.skippedReason, null);
  assert.ok(firstCompress.digestPath.startsWith('data/sessions/alpha/memories/daily/'));
  assert.equal(secondCompress.written, false);
  assert.equal(secondCompress.skippedReason, 'already-compressed');
  assert.equal(secondCompress.digestPath, firstCompress.digestPath);

  const alphaFragment = alphaTick.stimuli.find((stimulus) => stimulus.nodeId === 'memory-fragment');
  assert.ok(alphaFragment, 'Expected alpha tick to reuse retained daily residue through memory-fragment.');
  assert.match(alphaFragment.rawValue, /sensor-driven context runtime|retained fragment/i);

  assert.ok(!betaTick.stimuli.some((stimulus) => stimulus.nodeId === 'memory-fragment'));

  success = true;
  console.log('Verified built runtime compress→retain→retrieve flow: one CLI compress writes a bounded session digest, same-day compress skips, a later alpha tick reuses retained residue through memory-fragment, and beta cannot read alpha retention implicitly.');
} finally {
  if (success) {
    for (const rootDir of fixtureRoots) {
      await rm(rootDir, { recursive: true, force: true });
    }
  } else {
    for (const rootDir of fixtureRoots) {
      console.error(`Preserved failing daily-compression runtime fixtures at ${rootDir}.`);
    }
  }
}
