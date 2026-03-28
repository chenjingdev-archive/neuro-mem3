import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import { runSessionTurn } from '../src/core/turn.js';
import type { ContextPacket } from '../src/core/types.js';
import { loadDialogue } from '../src/storage/dialogue-store.js';
import { readRecentEvents } from '../src/storage/event-log.js';
import { loadState, saveState } from '../src/storage/state-store.js';
import { saveWeatherRecord } from '../src/storage/weather-store.js';

async function createTempRoot(): Promise<string> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-session-turn-service-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');
  return rootDir;
}

function createForecastServer() {
  const server = http.createServer((req, res) => {
    if (!req.url) {
      res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: true, reason: 'missing url' }));
      return;
    }

    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      latitude: 37.55,
      longitude: 127.0,
      timezone: 'Asia/Seoul',
      current: {
        time: 1774718100,
        temperature_2m: 3.9,
        weather_code: 1,
        wind_speed_10m: 2.9,
      },
    }));
  });

  return server;
}

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to determine forecast server port.');
  }

  return address.port;
}

async function withForecastUrl<T>(url: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.NEURO_MEM_WEATHER_FORECAST_URL;
  process.env.NEURO_MEM_WEATHER_FORECAST_URL = url;

  try {
    return await run();
  } finally {
    if (previous === undefined) {
      delete process.env.NEURO_MEM_WEATHER_FORECAST_URL;
    } else {
      process.env.NEURO_MEM_WEATHER_FORECAST_URL = previous;
    }
  }
}

function assertBoundedQuestion(question: ContextPacket['question']): void {
  if (question === null) {
    return;
  }

  assert.ok(question.endsWith('?'), 'expected question to stay interrogative');
  assert.ok(question.length <= 90, 'expected question to stay within the documented 90-character bound');
  assert.ok(!question.includes('\n'), 'expected question to stay on one line');
}

function assertBoundedPacket(packet: ContextPacket): void {
  assert.deepEqual(Object.keys(packet).sort(), ['eventAt', 'question', 'recentStimuli', 'reflection', 'sessionId', 'summary']);
  assert.ok(packet.recentStimuli.length > 0, 'expected bounded packet to include latest stimuli');
  for (const stimulus of packet.recentStimuli) {
    assert.deepEqual(Object.keys(stimulus).sort(), ['costTier', 'nodeId', 'stimulus', 'title']);
  }
  assert.deepEqual(Object.keys(packet.summary).sort(), ['activeTopic', 'dialogueCount', 'recentNodeIds', 'tickCount']);
  assertBoundedQuestion(packet.question);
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
  assert.equal(betaFirst.question, '현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?');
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

test('runSessionTurn keeps question separate and bounded when a medium stimulus joins the packet', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  await writeFile(
    path.join(rootDir, 'data', 'memories', 'topic.md'),
    '- sensor-driven context runtime keeps one bounded fragment in play when a visible turn needs topical carry-over.\n',
    'utf8',
  );

  const packet = await runSessionTurn(
    {
      sessionId: 'gamma',
      role: 'user',
      content: 'gamma opens with a visible turn that should still stay bounded',
    },
    { rootDir, now: new Date('2026-03-28T00:00:00.000Z') },
  );

  const paths = getRuntimePaths('gamma', { rootDir });
  const [events, state] = await Promise.all([readRecentEvents(paths, 1), loadState(paths)]);
  const latestEvent = events[0];

  assert.ok(packet.recentStimuli.some((stimulus) => stimulus.nodeId === 'memory-fragment'));
  assert.equal(packet.question, '현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?');
  assertBoundedQuestion(packet.question);
  assert.ok(!packet.reflection.includes(packet.question ?? ''));
  assert.equal(latestEvent?.question, packet.question);
  assert.ok(!latestEvent?.reflection.includes(latestEvent.question ?? ''));
  assert.ok(latestEvent?.stimuli.some((stimulus) => stimulus.nodeId === 'memory-fragment'));
  assert.ok(state.recentNodes.includes('memory-fragment'));
});

test('runSessionTurn keeps packet bounded when a configured weather stimulus joins the session', async (t) => {
  const rootDir = await createTempRoot();
  const forecastServer = createForecastServer();
  const port = await listen(forecastServer);

  t.after(async () => {
    await new Promise<void>((resolve) => forecastServer.close(() => resolve()));
    await rm(rootDir, { recursive: true, force: true });
  });

  const paths = getRuntimePaths('weather-packet', { rootDir });
  const defaultState = await loadState(paths);
  await saveState(paths, {
    ...defaultState,
    activeTopic: '  ',
    selfState: {
      ...defaultState.selfState,
      externalStimulusDebt: 'high',
    },
  });
  await saveWeatherRecord(paths, {
    config: {
      label: 'Seoul, South Korea',
      latitude: 37.5665,
      longitude: 126.978,
      timezone: 'Asia/Seoul',
      countryCode: 'KR',
      query: 'Seoul',
    },
    snapshot: null,
    metadata: {
      lastSuccessAt: null,
      lastFailureAt: null,
      failureReason: null,
      retryAfter: null,
      consecutiveFailures: 0,
    },
  });

  await withForecastUrl(`http://127.0.0.1:${port}/v1/forecast`, async () => {
    const packet = await runSessionTurn(
      {
        sessionId: 'weather-packet',
        role: 'user',
        content: 'weather should stay bounded inside the packet',
      },
      { rootDir, now: new Date('2026-03-29T00:10:00.000Z') },
    );

    const events = await readRecentEvents(paths, 1);
    const latestEvent = events[0];
    const weatherStimulus = packet.recentStimuli.find((stimulus) => stimulus.nodeId === 'weather');

    assertBoundedPacket(packet);
    assert.ok(weatherStimulus, 'expected bounded packet to include weather when configured');
    assert.equal(weatherStimulus?.costTier, 'external');
    assert.match(weatherStimulus?.stimulus ?? '', /^날씨 감지: /);
    assert.ok(!('sensorId' in (weatherStimulus ?? {})));
    assert.ok(latestEvent?.stimuli.some((stimulus) => stimulus.nodeId === 'weather'));
    assert.equal(latestEvent?.state.selfState.externalStimulusDebt, 'low');
  });
});
