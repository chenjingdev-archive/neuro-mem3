import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import { runSessionTurn } from '../src/core/turn.js';
import type { ContextPacket } from '../src/core/types.js';
import { loadDialogue } from '../src/storage/dialogue-store.js';
import { readRecentEvents } from '../src/storage/event-log.js';
import { loadState } from '../src/storage/state-store.js';

async function createTempRoot(): Promise<string> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-session-turn-service-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');
  return rootDir;
}

function assertBoundedPacket(packet: ContextPacket): void {
  assert.deepEqual(Object.keys(packet).sort(), ['eventAt', 'question', 'recentStimuli', 'reflection', 'sessionId', 'summary']);
  assert.ok(packet.recentStimuli.length > 0, 'expected bounded packet to include latest stimuli');
  for (const stimulus of packet.recentStimuli) {
    assert.deepEqual(Object.keys(stimulus).sort(), ['costTier', 'nodeId', 'stimulus', 'title']);
  }
  assert.deepEqual(Object.keys(packet.summary).sort(), ['activeTopic', 'dialogueCount', 'recentNodeIds', 'tickCount']);
}

function assertChosenNodeIds(packet: ContextPacket, expected: string[]): void {
  assert.deepEqual(packet.summary.recentNodeIds, expected);
}

test('runSessionTurn rejects malformed visible turns without partial writes', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  await assert.rejects(
    runSessionTurn({ sessionId: '../escape', role: 'user', content: 'bad turn' }, { rootDir }),
    /sessionId|session path/i,
  );
  await assert.rejects(
    runSessionTurn({ sessionId: 'beta', role: 'user', content: '   ' }, { rootDir }),
    /content must not be blank/i,
  );
  await assert.rejects(
    runSessionTurn({ sessionId: 'beta', role: 'system' as never, content: 'bad turn' }, { rootDir }),
    /unsupported visible turn role/i,
  );

  await assert.rejects(access(path.join(rootDir, 'data', 'sessions', 'beta')));
  await assert.rejects(access(path.join(rootDir, 'data', 'state.json')));
  await assert.rejects(access(path.join(rootDir, 'data', 'events.jsonl')));
  await assert.rejects(access(path.join(rootDir, 'data', 'dialogue.jsonl')));
  await assert.rejects(readdir(path.join(rootDir, 'data', 'sessions')));
});

test('runSessionTurn returns bounded packets and isolated persisted artifacts per session', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const alphaPacket = await runSessionTurn(
    {
      sessionId: 'alpha',
      role: 'user',
      content: 'alpha opens the conversation',
    },
    { rootDir, now: new Date('2026-03-28T00:00:00.000Z') },
  );
  const betaPacket = await runSessionTurn(
    {
      sessionId: 'beta',
      role: 'assistant',
      content: 'beta answers in its own lane',
    },
    { rootDir, now: new Date('2026-03-28T00:00:30.000Z') },
  );

  assertBoundedPacket(alphaPacket);
  assertBoundedPacket(betaPacket);
  assert.equal(alphaPacket.sessionId, 'alpha');
  assert.equal(betaPacket.sessionId, 'beta');
  assert.equal(alphaPacket.summary.dialogueCount, 1);
  assert.equal(betaPacket.summary.dialogueCount, 1);
  assertChosenNodeIds(alphaPacket, ['time', 'recent-dialogue', 'introspection']);
  assertChosenNodeIds(betaPacket, ['time', 'recent-dialogue', 'introspection']);

  const alphaDialogueStimulus = alphaPacket.recentStimuli.find((stimulus) => stimulus.nodeId === 'recent-dialogue');
  const betaDialogueStimulus = betaPacket.recentStimuli.find((stimulus) => stimulus.nodeId === 'recent-dialogue');
  assert.ok(alphaDialogueStimulus?.stimulus.includes('alpha opens the conversation'));
  assert.ok(!alphaDialogueStimulus?.stimulus.includes('beta answers in its own lane'));
  assert.ok(betaDialogueStimulus?.stimulus.includes('beta answers in its own lane'));
  assert.ok(!betaDialogueStimulus?.stimulus.includes('alpha opens the conversation'));

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });
  const [alphaDialogue, betaDialogue, alphaEvents, betaEvents, alphaState, betaState] = await Promise.all([
    loadDialogue(alphaPaths),
    loadDialogue(betaPaths),
    readRecentEvents(alphaPaths, 5),
    readRecentEvents(betaPaths, 5),
    loadState(alphaPaths),
    loadState(betaPaths),
  ]);

  assert.equal(alphaDialogue.length, 1);
  assert.equal(betaDialogue.length, 1);
  assert.equal(alphaDialogue[0]?.content, 'alpha opens the conversation');
  assert.equal(betaDialogue[0]?.content, 'beta answers in its own lane');
  assert.equal(alphaEvents.length, 1);
  assert.equal(betaEvents.length, 1);
  assert.equal(alphaState.tickCount, 1);
  assert.equal(betaState.tickCount, 1);
  assert.deepEqual(alphaPacket.summary.recentNodeIds, alphaEvents[0]?.chosenNodeIds);
  assert.deepEqual(betaPacket.summary.recentNodeIds, betaEvents[0]?.chosenNodeIds);
  assert.equal(alphaPacket.summary.tickCount, alphaState.tickCount);
  assert.equal(betaPacket.summary.tickCount, betaState.tickCount);
  await readFile(alphaPaths.dialogueFile, 'utf8');
  await readFile(betaPaths.dialogueFile, 'utf8');
});

test('runSessionTurn preserves scheduler branch behavior per session without cross-session leakage', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const alphaFirst = await runSessionTurn(
    {
      sessionId: 'alpha',
      role: 'user',
      content: 'alpha first turn',
    },
    { rootDir, now: new Date('2026-03-28T00:00:00.000Z') },
  );
  const alphaSecond = await runSessionTurn(
    {
      sessionId: 'alpha',
      role: 'assistant',
      content: 'alpha second turn',
    },
    { rootDir, now: new Date('2026-03-28T00:01:01.000Z') },
  );
  const betaFirst = await runSessionTurn(
    {
      sessionId: 'beta',
      role: 'user',
      content: 'beta first turn',
    },
    { rootDir, now: new Date('2026-03-28T00:01:02.000Z') },
  );

  assertChosenNodeIds(alphaFirst, ['time', 'recent-dialogue', 'introspection']);
  assertChosenNodeIds(alphaSecond, ['time', 'recent-dialogue', 'random-word']);
  assertChosenNodeIds(betaFirst, ['time', 'recent-dialogue', 'introspection']);
  assert.equal(alphaSecond.question, '이 단어를 현재 활성 주제와 연결할 수 있는가?');
  assert.equal(betaFirst.question, '지금 루프는 설명보다 질문을 더 만들어내고 있는가?');
  assert.ok(alphaSecond.recentStimuli.every((stimulus) => stimulus.costTier === 'instant'));
  assert.ok(betaFirst.recentStimuli.every((stimulus) => stimulus.costTier === 'instant'));
  assert.equal(alphaSecond.summary.dialogueCount, 2);
  assert.equal(betaFirst.summary.dialogueCount, 1);

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });
  const [alphaEvents, betaEvents] = await Promise.all([
    readRecentEvents(alphaPaths, 5),
    readRecentEvents(betaPaths, 5),
  ]);

  assert.equal(alphaEvents.length, 2);
  assert.equal(betaEvents.length, 1);
  assert.ok(alphaEvents.every((event) => !JSON.stringify(event).includes('beta first turn')));
  assert.ok(betaEvents.every((event) => !JSON.stringify(event).includes('alpha first turn')));
});
