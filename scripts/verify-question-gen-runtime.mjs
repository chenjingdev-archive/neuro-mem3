import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const builtTurnEntrypoint = path.join(repoRoot, 'dist', 'core', 'turn.js');
const builtLoopEntrypoint = path.join(repoRoot, 'dist', 'core', 'loop.js');
const builtPathsEntrypoint = path.join(repoRoot, 'dist', 'core', 'paths.js');
const builtStateStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'state-store.js');
const builtDialogueStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'dialogue-store.js');
const builtEventLogEntrypoint = path.join(repoRoot, 'dist', 'storage', 'event-log.js');

function assertBoundedQuestion(question) {
  if (question === null) {
    return;
  }

  assert.ok(question.endsWith('?'), 'Expected question to stay interrogative.');
  assert.ok(question.length <= 90, 'Expected question to stay within the documented 90-character bound.');
  assert.ok(!question.includes('\n'), 'Expected question to stay on one line.');
}

async function createFixtureRoot(memoryFiles = {}) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-question-gen-runtime-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');

  for (const [name, content] of Object.entries(memoryFiles)) {
    await writeFile(path.join(rootDir, 'data', 'memories', name), content, 'utf8');
  }

  return rootDir;
}

await Promise.all([
  access(builtTurnEntrypoint),
  access(builtLoopEntrypoint),
  access(builtPathsEntrypoint),
  access(builtStateStoreEntrypoint),
  access(builtDialogueStoreEntrypoint),
  access(builtEventLogEntrypoint),
]).catch((error) => {
  throw new Error(`Missing built question-gen runtime entrypoint. Run pnpm run build first. ${error instanceof Error ? error.message : String(error)}`);
});

const { runSessionTurn } = await import(pathToFileURL(builtTurnEntrypoint).href);
const { runTickForSession } = await import(pathToFileURL(builtLoopEntrypoint).href);
const { getRuntimePaths } = await import(pathToFileURL(builtPathsEntrypoint).href);
const { loadState } = await import(pathToFileURL(builtStateStoreEntrypoint).href);
const { loadDialogue } = await import(pathToFileURL(builtDialogueStoreEntrypoint).href);
const { readRecentEvents } = await import(pathToFileURL(builtEventLogEntrypoint).href);

const fixtureRoots = [];
let success = false;

try {
  const rootDir = await createFixtureRoot({
    'topic.md': '- sensor-driven context runtime keeps one bounded fragment in play when a visible turn needs topical carry-over.\n',
  });
  fixtureRoots.push(rootDir);

  const randomSessionId = 'verify-question-runtime';
  const firstPacket = await runSessionTurn(
    {
      sessionId: randomSessionId,
      role: 'user',
      content: 'first visible turn for bounded question runtime proof',
    },
    { rootDir, now: new Date('2026-03-28T00:00:00.000Z') },
  );

  assert.ok(firstPacket.recentStimuli.some((stimulus) => stimulus.nodeId === 'memory-fragment'));
  assert.equal(firstPacket.question, '현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?');
  assertBoundedQuestion(firstPacket.question);
  assert.ok(!firstPacket.reflection.includes(firstPacket.question ?? ''));
  assert.ok(firstPacket.recentStimuli.every((stimulus) => stimulus.nodeId !== 'question-gen'));

  const randomPaths = getRuntimePaths(randomSessionId, { rootDir });
  const randomEventsAfterFirst = await readRecentEvents(randomPaths, 1);
  const firstEvent = randomEventsAfterFirst[0];

  assert.equal(firstEvent?.question, firstPacket.question);
  assert.ok(!firstEvent?.reflection.includes(firstEvent.question ?? ''));
  assert.ok(firstEvent?.stimuli.every((stimulus) => stimulus.nodeId !== 'question-gen'));

  const secondPacket = await runSessionTurn(
    {
      sessionId: randomSessionId,
      role: 'assistant',
      content: 'second visible turn for the random-word branch',
    },
    { rootDir, now: new Date('2026-03-28T00:01:01.000Z') },
  );

  assert.ok(secondPacket.recentStimuli.some((stimulus) => stimulus.nodeId === 'random-word'));
  assert.equal(secondPacket.question, '이 단어를 현재 활성 주제와 연결할 수 있는가?');
  assertBoundedQuestion(secondPacket.question);
  assert.ok(!secondPacket.reflection.includes(secondPacket.question ?? ''));
  assert.ok(secondPacket.recentStimuli.every((stimulus) => stimulus.nodeId !== 'question-gen'));

  const allRandomEvents = await readRecentEvents(randomPaths, 2);
  assert.equal(allRandomEvents.length, 2);
  assert.equal(allRandomEvents[0]?.question, firstPacket.question);
  assert.equal(allRandomEvents[1]?.question, secondPacket.question);
  assert.ok(allRandomEvents.every((event) => event.stimuli.every((stimulus) => stimulus.nodeId !== 'question-gen')));

  const silenceSessionId = 'verify-question-silence';
  await runSessionTurn(
    {
      sessionId: silenceSessionId,
      role: 'user',
      content: 'silence probe turn',
    },
    { rootDir, now: new Date('2026-03-28T00:05:00.000Z') },
  );

  const silencePaths = getRuntimePaths(silenceSessionId, { rootDir });
  const [stateAfterSilenceSetup, dialogueAfterSilenceSetup] = await Promise.all([
    loadState(silencePaths),
    loadDialogue(silencePaths),
  ]);

  const silenceEvent = await runTickForSession({
    paths: silencePaths,
    state: stateAfterSilenceSetup,
    dialogue: dialogueAfterSilenceSetup,
    now: new Date('2026-03-28T00:05:30.000Z'),
  });

  assert.deepEqual(silenceEvent.chosenNodeIds, ['silence']);
  assert.equal(silenceEvent.question, null);
  assert.equal(silenceEvent.stimuli[0]?.nodeId, 'silence');

  success = true;
  console.log(
    'Verified built runtime code emits one bounded topic-retention question, then null on the sub-minute silence path, then the bounded random-word question without duplicating question-gen inside stimuli.',
  );
} finally {
  if (success) {
    for (const rootDir of fixtureRoots) {
      await rm(rootDir, { recursive: true, force: true });
    }
  } else {
    for (const rootDir of fixtureRoots) {
      console.error(`Preserved failing question-gen fixtures at ${rootDir}.`);
    }
  }
}
