import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import { readRecentEvents } from '../src/storage/event-log.js';
import { loadState } from '../src/storage/state-store.js';
import {
  DEFAULT_INSPECT_EVENTS_LIMIT,
  MAX_INSPECT_EVENTS_LIMIT,
} from '../src/mcp/schemas.js';
import {
  handleCommitTool,
  handleInspectTool,
  handlePrepareTool,
  sessionToolDefinitions,
} from '../src/mcp/tools.js';

async function createTempRoot(memoryFiles: Record<string, string> = {}): Promise<string> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-mcp-session-tools-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');

  for (const [name, content] of Object.entries(memoryFiles)) {
    await writeFile(path.join(rootDir, 'data', 'memories', name), content, 'utf8');
  }

  return rootDir;
}

function assertBoundedQuestion(question: string | null): void {
  if (question === null) {
    return;
  }

  assert.ok(question.endsWith('?'), 'expected MCP packet question to stay interrogative');
  assert.ok(question.length <= 90, 'expected MCP packet question to stay within the documented 90-character bound');
  assert.ok(!question.includes('\n'), 'expected MCP packet question to stay on one line');
}

async function readSessionFiles(rootDir: string, sessionId: string): Promise<Record<string, string>> {
  const paths = getRuntimePaths(sessionId, { rootDir });
  const files = [paths.stateFile, paths.eventsFile, paths.dialogueFile];
  const entries = await Promise.all(
    files.map(async (filePath) => {
      const text = await readFile(filePath, 'utf8');
      return [path.basename(filePath), text] as const;
    }),
  );

  return Object.fromEntries(entries);
}

test('tool definitions expose exactly prepare, commit, and inspect', () => {
  assert.deepEqual(Object.keys(sessionToolDefinitions).sort(), ['commit', 'inspect', 'prepare']);
  assert.deepEqual(
    Object.values(sessionToolDefinitions)
      .map((definition) => definition.name)
      .sort(),
    ['commit', 'inspect', 'prepare'],
  );
});

test('prepare and inspect stay read-only for a fresh session and return empty context', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const sessionId = 'fresh-session';
  const prepareResult = await handlePrepareTool({ sessionId }, { rootDir });
  const inspectStateResult = await handleInspectTool({ sessionId, target: 'state' }, { rootDir });
  const inspectEventsResult = await handleInspectTool({ sessionId, target: 'events' }, { rootDir });

  assert.deepEqual(prepareResult, {
    sessionId,
    hasContext: false,
    packet: null,
    summary: {
      tickCount: 0,
      activeTopic: 'sensor-driven context runtime',
      recentNodeIds: [],
      dialogueCount: 0,
    },
  });
  assert.equal(inspectStateResult.sessionId, sessionId);
  assert.equal(inspectStateResult.target, 'state');
  assert.equal(inspectStateResult.state.tickCount, 0);
  assert.equal(inspectEventsResult.sessionId, sessionId);
  assert.equal(inspectEventsResult.target, 'events');
  assert.equal(inspectEventsResult.limit, DEFAULT_INSPECT_EVENTS_LIMIT);
  assert.deepEqual(inspectEventsResult.events, []);

  await assert.rejects(access(path.join(rootDir, 'data', 'sessions', sessionId)));
});

test('commit reuses the bounded packet seam while prepare and inspect remain read-only on existing sessions', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const sessionId = 'alpha';
  const commitResult = await handleCommitTool(
    {
      sessionId,
      role: 'user',
      content: 'alpha opens the MCP lane',
      createdAt: '2026-03-28T00:00:00.000Z',
    },
    { rootDir, now: new Date('2026-03-28T00:00:00.000Z') },
  );
  const beforeReadOnlyCalls = await readSessionFiles(rootDir, sessionId);

  const prepareResult = await handlePrepareTool({ sessionId }, { rootDir });
  const inspectStateResult = await handleInspectTool({ sessionId, target: 'state' }, { rootDir });
  const inspectEventsResult = await handleInspectTool({ sessionId, target: 'events', limit: 1 }, { rootDir });

  const paths = getRuntimePaths(sessionId, { rootDir });
  const [storedState, storedEvents, afterReadOnlyCalls] = await Promise.all([
    loadState(paths),
    readRecentEvents(paths, 1),
    readSessionFiles(rootDir, sessionId),
  ]);

  assert.equal(prepareResult.hasContext, true);
  assert.deepEqual(prepareResult.packet, commitResult);
  assert.deepEqual(prepareResult.summary, commitResult.summary);
  assertBoundedQuestion(commitResult.question);
  assertBoundedQuestion(prepareResult.packet?.question ?? null);
  assert.deepEqual(inspectStateResult, {
    sessionId,
    target: 'state',
    state: storedState,
  });
  assert.deepEqual(inspectEventsResult, {
    sessionId,
    target: 'events',
    limit: 1,
    events: storedEvents,
  });
  assert.deepEqual(afterReadOnlyCalls, beforeReadOnlyCalls);
});

test('tool handlers reject malformed inputs without partial writes', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  await assert.rejects(handlePrepareTool({ sessionId: '../escape' }, { rootDir }), /prepare .*sessionId|session path/i);
  await assert.rejects(
    handleCommitTool({ sessionId: 'beta', role: 'user', content: '   ' }, { rootDir }),
    /commit .*content must not be blank/i,
  );
  await assert.rejects(
    handleCommitTool({ sessionId: 'beta', role: 'system', content: 'bad role' }, { rootDir }),
    /commit .*role/i,
  );
  await assert.rejects(
    handleCommitTool(
      { sessionId: 'beta', role: 'assistant', content: 'bad timestamp', createdAt: 'not-a-date' },
      { rootDir },
    ),
    /commit .*createdAt/i,
  );
  await assert.rejects(
    handleInspectTool({ sessionId: 'beta', target: 'events', limit: 0 }, { rootDir }),
    /inspect .*limit/i,
  );
  await assert.rejects(
    handleInspectTool({ sessionId: 'beta', target: 'events', limit: MAX_INSPECT_EVENTS_LIMIT + 1 }, { rootDir }),
    /inspect .*limit/i,
  );
  await assert.rejects(
    handleInspectTool({ sessionId: 'beta', target: 'state', limit: 1 }, { rootDir }),
    /inspect .*limit|unrecognized/i,
  );

  await assert.rejects(access(path.join(rootDir, 'data', 'sessions', 'beta')));
});

test('commit accepts assistant turns, inspect events stay bounded, and sessions stay isolated', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  await handleCommitTool(
    {
      sessionId: 'alpha',
      role: 'user',
      content: 'alpha first turn',
      createdAt: '2026-03-28T00:00:00.000Z',
    },
    { rootDir, now: new Date('2026-03-28T00:00:00.000Z') },
  );
  const alphaLatestPacket = await handleCommitTool(
    {
      sessionId: 'alpha',
      role: 'assistant',
      content: 'alpha assistant reply',
      createdAt: '2026-03-28T00:01:01.000Z',
    },
    { rootDir, now: new Date('2026-03-28T00:01:01.000Z') },
  );
  const betaPacket = await handleCommitTool(
    {
      sessionId: 'beta',
      role: 'assistant',
      content: 'beta stays isolated',
      createdAt: '2026-03-28T00:01:02.000Z',
    },
    { rootDir, now: new Date('2026-03-28T00:01:02.000Z') },
  );

  const alphaPrepare = await handlePrepareTool({ sessionId: 'alpha' }, { rootDir });
  const betaPrepare = await handlePrepareTool({ sessionId: 'beta' }, { rootDir });
  const alphaEvents = await handleInspectTool({ sessionId: 'alpha', target: 'events', limit: 1 }, { rootDir });
  const betaEvents = await handleInspectTool({ sessionId: 'beta', target: 'events', limit: 1 }, { rootDir });

  assert.equal(alphaLatestPacket.summary.dialogueCount, 2);
  assert.equal(betaPacket.summary.dialogueCount, 1);
  assertBoundedQuestion(alphaLatestPacket.question);
  assertBoundedQuestion(betaPacket.question);
  assert.deepEqual(alphaPrepare.packet, alphaLatestPacket);
  assert.deepEqual(betaPrepare.packet, betaPacket);
  assert.equal(alphaEvents.events.length, 1);
  assert.equal(betaEvents.events.length, 1);
  assert.equal(alphaEvents.limit, 1);
  assert.equal(betaEvents.limit, 1);

  const alphaSerialized = JSON.stringify({ alphaPrepare, alphaEvents });
  const betaSerialized = JSON.stringify({ betaPrepare, betaEvents });
  assert.ok(alphaSerialized.includes('alpha assistant reply'));
  assert.ok(!alphaSerialized.includes('beta stays isolated'));
  assert.ok(betaSerialized.includes('beta stays isolated'));
  assert.ok(!betaSerialized.includes('alpha assistant reply'));
});

test('commit keeps question separate and bounded when a medium stimulus joins the MCP packet', async (t) => {
  const rootDir = await createTempRoot({
    'topic.md': '- sensor-driven context runtime keeps one bounded fragment in play when MCP returns a packet.\n',
  });
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const sessionId = 'gamma';
  const packet = await handleCommitTool(
    {
      sessionId,
      role: 'user',
      content: 'gamma opens the MCP lane with a visible turn',
      createdAt: '2026-03-28T00:00:00.000Z',
    },
    { rootDir, now: new Date('2026-03-28T00:00:00.000Z') },
  );
  const inspectedEvents = await handleInspectTool({ sessionId, target: 'events', limit: 1 }, { rootDir });
  const latestEvent = inspectedEvents.events[0];

  assert.ok(packet.recentStimuli.some((stimulus) => stimulus.nodeId === 'memory-fragment'));
  assert.equal(packet.question, '현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?');
  assertBoundedQuestion(packet.question);
  assert.ok(!packet.reflection.includes(packet.question ?? ''));
  assert.equal(latestEvent?.question, packet.question);
  assert.ok(!latestEvent?.reflection.includes(latestEvent.question ?? ''));
  assert.ok(latestEvent?.stimuli.some((stimulus) => stimulus.nodeId === 'memory-fragment'));
});
