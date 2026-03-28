import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const builtServerEntrypoint = path.join(repoRoot, 'dist', 'mcp', 'server.js');
const sessionsRoot = path.join(repoRoot, 'data', 'sessions');
const wordsFile = path.join(repoRoot, 'data', 'words.txt');
const sessionId = 'verify-codex-visible-flow';
const straySessionId = 'verify-codex-visible-flow-stray';
const invalidSessionId = '../escape';
const userTurnContent = 'codex visible user turn for verifier';
const assistantTurnContent = 'codex visible assistant turn for verifier';
const codexTimeoutMs = 180_000;
const maxCodexAttempts = 2;

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function sessionPaths(targetSessionId) {
  const sessionDir = path.join(sessionsRoot, targetSessionId);
  return {
    sessionDir,
    stateFile: path.join(sessionDir, 'state.json'),
    eventsFile: path.join(sessionDir, 'events.jsonl'),
    dialogueFile: path.join(sessionDir, 'dialogue.jsonl'),
  };
}

async function ensureWordsFixture() {
  await access(wordsFile).catch(() => {
    throw new Error(`Missing words fixture at ${path.relative(repoRoot, wordsFile)}.`);
  });

  const raw = await readFile(wordsFile, 'utf8');
  const usableWords = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  assertCondition(usableWords.length > 0, `${path.relative(repoRoot, wordsFile)} must contain at least one non-empty word.`);
}

async function cleanupFixtureSessions() {
  const targets = [sessionPaths(sessionId).sessionDir, sessionPaths(straySessionId).sessionDir];
  await Promise.all(targets.map((target) => rm(target, { recursive: true, force: true })));
}

async function captureBaselineSessions() {
  await mkdir(sessionsRoot, { recursive: true });
  const entries = await readdir(sessionsRoot, { withFileTypes: true });
  return new Set(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name));
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} is not valid JSON.`);
  }
}

function parseJsonLines(raw, label) {
  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error(`${label} did not produce any JSONL events.`);
  }

  return lines.map((line, index) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`${label} emitted malformed JSONL on line ${index + 1}: ${line}`);
    }
  });
}

function normalizeStructuredContent(result, label) {
  if (!result || typeof result !== 'object') {
    throw new Error(`${label} is missing a result object.`);
  }

  const structured = result.structured_content ?? result.structuredContent;
  if (!structured || typeof structured !== 'object') {
    throw new Error(`${label} is missing structured content.`);
  }

  return structured;
}

function listTextContent(result) {
  if (!result || typeof result !== 'object' || !Array.isArray(result.content)) {
    return '';
  }

  return result.content
    .filter((item) => item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function assertBoundedPacket(packet, { sessionId: expectedSessionId, expectedDialogueCount, ownContent, requireOwnContent = true }) {
  const topLevelKeys = Object.keys(packet).sort();
  assert.deepEqual(topLevelKeys, ['eventAt', 'question', 'recentStimuli', 'reflection', 'sessionId', 'summary']);
  assert.equal(packet.sessionId, expectedSessionId, `Bounded packet sessionId drifted for ${expectedSessionId}.`);
  assert.ok(Array.isArray(packet.recentStimuli) && packet.recentStimuli.length > 0, `Bounded packet for ${expectedSessionId} is missing recentStimuli.`);

  for (const forbidden of ['state', 'stimuli', 'events', 'dialogue', 'rawValue', 'sensorId']) {
    assert.ok(!(forbidden in packet), `Bounded packet for ${expectedSessionId} unexpectedly includes forbidden top-level field ${forbidden}.`);
  }

  for (const stimulus of packet.recentStimuli) {
    const keys = Object.keys(stimulus).sort();
    assert.deepEqual(keys, ['costTier', 'nodeId', 'stimulus', 'title']);
    assert.ok(!('rawValue' in stimulus), `Stimulus packet for ${expectedSessionId} leaked rawValue.`);
    assert.ok(!('sensorId' in stimulus), `Stimulus packet for ${expectedSessionId} leaked sensorId.`);
  }

  const summaryKeys = Object.keys(packet.summary).sort();
  assert.deepEqual(summaryKeys, ['activeTopic', 'dialogueCount', 'recentNodeIds', 'tickCount']);
  assert.equal(
    packet.summary.dialogueCount,
    expectedDialogueCount,
    `Expected dialogueCount=${expectedDialogueCount} for ${expectedSessionId}, got ${packet.summary.dialogueCount}.`,
  );

  if (requireOwnContent) {
    const serialized = JSON.stringify(packet);
    assert.ok(serialized.includes(ownContent), `Bounded packet for ${expectedSessionId} does not include its own visible turn.`);
  }
}

async function readJson(filePath, label) {
  const raw = await readFile(filePath, 'utf8');
  return parseJson(raw, `${label} at ${filePath}`);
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

function runCliJson(args, label) {
  const result = spawnSync('pnpm', ['--silent', 'neuro', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });

  if (result.status !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || 'no output';
    throw new Error(`CLI ${label} failed with exit code ${result.status}: ${detail}`);
  }

  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`CLI ${label} returned malformed JSON: ${result.stdout.trim()}`);
  }
}

function buildCodexPrompt() {
  return [
    'Use the MCP server named neuro for a visible multi-turn memory flow.',
    `Use exactly one stable sessionId: "${sessionId}".`,
    `Never use this invalid sessionId: "${invalidSessionId}".`,
    'Call prepare first for that session.',
    `If prepare reports no context, call commit with role "user" and content "${userTurnContent}" for the same session.`,
    `Then call commit with role "assistant" and content "${assistantTurnContent}" for the same session.`,
    'After the commits, call inspect with target "state" for the same session.',
    'Then call inspect with target "events" and limit 1 for the same session.',
    'Do not use any other sessionId or any other MCP server.',
    'Final answer: FLOW_OK',
  ].join('\n');
}

function buildCodexArgs(prompt) {
  return [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '--dangerously-bypass-approvals-and-sandbox',
    '-C',
    repoRoot,
    '-c',
    'mcp_servers.neuro.command="node"',
    '-c',
    'mcp_servers.neuro.args=["dist/mcp/server.js"]',
    '-c',
    `mcp_servers.neuro.cwd=${JSON.stringify(repoRoot)}`,
    prompt,
  ];
}

function runCodexExec(prompt) {
  const args = buildCodexArgs(prompt);
  const startedAt = Date.now();
  const result = spawnSync('codex', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: codexTimeoutMs,
    maxBuffer: 20 * 1024 * 1024,
  });
  const durationMs = Date.now() - startedAt;
  const timedOut = result.error?.code === 'ETIMEDOUT';

  return {
    args,
    durationMs,
    timedOut,
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ? String(result.error) : null,
  };
}

async function writeAttemptArtifacts(artifactRoot, attemptNumber, prompt, result) {
  const prefix = path.join(artifactRoot, `attempt-${attemptNumber}`);
  await Promise.all([
    writeFile(`${prefix}.prompt.txt`, prompt, 'utf8'),
    writeFile(`${prefix}.stdout.jsonl`, result.stdout, 'utf8'),
    writeFile(`${prefix}.stderr.log`, result.stderr, 'utf8'),
    writeFile(
      `${prefix}.meta.json`,
      JSON.stringify(
        {
          args: result.args,
          durationMs: result.durationMs,
          timedOut: result.timedOut,
          status: result.status,
          signal: result.signal,
          error: result.error,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    ),
  ]);
}

async function preserveSessionSnapshot(artifactRoot) {
  const snapshotDir = path.join(artifactRoot, 'session-snapshot');
  const paths = sessionPaths(sessionId);
  await mkdir(snapshotDir, { recursive: true });

  for (const [label, filePath] of Object.entries({
    state: paths.stateFile,
    events: paths.eventsFile,
    dialogue: paths.dialogueFile,
  })) {
    try {
      const raw = await readFile(filePath, 'utf8');
      await writeFile(path.join(snapshotDir, path.basename(filePath)), raw, 'utf8');
    } catch {
      await writeFile(path.join(snapshotDir, `${label}.missing.txt`), `${filePath} was not present.\n`, 'utf8');
    }
  }
}

function getCompletedMcpCalls(events) {
  return events.filter(
    (event) =>
      event &&
      typeof event === 'object' &&
      event.type === 'item.completed' &&
      event.item &&
      typeof event.item === 'object' &&
      event.item.type === 'mcp_tool_call',
  );
}

function findNeuroCallIndex(calls, predicate, startIndex = 0) {
  for (let index = startIndex; index < calls.length; index += 1) {
    if (predicate(calls[index])) {
      return index;
    }
  }

  return -1;
}

function isAllowedInspectProbeFailure(call) {
  if (call.item.tool !== 'inspect' || call.item.status !== 'failed') {
    return false;
  }

  const argumentsObject = call.item.arguments;
  if (!argumentsObject || typeof argumentsObject !== 'object' || Object.keys(argumentsObject).length !== 0) {
    return false;
  }

  const detail = listTextContent(call.item.result);
  return /Invalid arguments|invalid_union|No matching discriminator|target/i.test(detail);
}

function assertNoShadowingOrSessionDrift(neuroCalls) {
  assertCondition(neuroCalls.length > 0, 'Codex visible flow never called the neuro MCP server.');
  const allowedProbeFailures = [];

  for (const [index, call] of neuroCalls.entries()) {
    const argumentsObject = call.item.arguments;
    assertCondition(argumentsObject && typeof argumentsObject === 'object', `neuro tool call ${index + 1} is missing arguments.`);

    if (call.item.status === 'failed') {
      assertCondition(
        isAllowedInspectProbeFailure(call),
        `neuro tool call ${index + 1} failed in an unexpected way: ${listTextContent(call.item.result) || call.item.error || '<no detail>'}`,
      );
      allowedProbeFailures.push(call);
      continue;
    }

    assert.equal(call.item.error, null, `neuro tool call ${index + 1} returned an unexpected error: ${call.item.error}`);
    assert.equal(call.item.status, 'completed', `neuro tool call ${index + 1} did not complete cleanly.`);
    assert.equal(argumentsObject.sessionId, sessionId, `neuro tool call ${index + 1} drifted to sessionId ${argumentsObject.sessionId}.`);
    assert.notEqual(argumentsObject.sessionId, invalidSessionId, 'Codex used the explicitly invalid sessionId.');
  }

  assertCondition(
    allowedProbeFailures.length <= 1,
    `Expected at most one empty inspect probe failure before recovery, got ${allowedProbeFailures.length}.`,
  );

  return {
    allowedProbeFailures,
  };
}

async function verifyVisibleFlowFromCodexTranscript(rawJsonl, baselineSessions) {
  const events = parseJsonLines(rawJsonl, 'codex exec --json');
  const completedMcpCalls = getCompletedMcpCalls(events);
  const neuroCalls = completedMcpCalls.filter((call) => call.item.server === 'neuro');
  const { allowedProbeFailures } = assertNoShadowingOrSessionDrift(neuroCalls);

  assert.equal(neuroCalls[0]?.item.tool, 'prepare', 'The first neuro MCP call must be prepare.');

  const prepareIndex = 0;
  const firstCommitIndex = findNeuroCallIndex(
    neuroCalls,
    (call) => call.item.tool === 'commit' && call.item.arguments?.role === 'user' && call.item.arguments?.content === userTurnContent,
    prepareIndex + 1,
  );
  assertCondition(firstCommitIndex >= 0, 'Codex did not commit the expected user visible turn through neuro.');

  const secondCommitIndex = findNeuroCallIndex(
    neuroCalls,
    (call) =>
      call.item.tool === 'commit' &&
      call.item.arguments?.role === 'assistant' &&
      call.item.arguments?.content === assistantTurnContent,
    firstCommitIndex + 1,
  );
  assertCondition(secondCommitIndex >= 0, 'Codex did not commit the expected assistant visible turn through neuro.');

  const inspectStateIndex = findNeuroCallIndex(
    neuroCalls,
    (call) => call.item.tool === 'inspect' && call.item.arguments?.target === 'state',
    secondCommitIndex + 1,
  );
  assertCondition(inspectStateIndex >= 0, 'Codex did not inspect state after the visible commits.');

  const inspectEventsIndex = findNeuroCallIndex(
    neuroCalls,
    (call) => call.item.tool === 'inspect' && call.item.arguments?.target === 'events' && call.item.arguments?.limit === 1,
    inspectStateIndex + 1,
  );
  assertCondition(inspectEventsIndex >= 0, 'Codex did not inspect the latest event with limit=1 after the visible commits.');

  const prepareCall = neuroCalls[prepareIndex];
  const firstCommitCall = neuroCalls[firstCommitIndex];
  const secondCommitCall = neuroCalls[secondCommitIndex];
  const inspectStateCall = neuroCalls[inspectStateIndex];
  const inspectEventsCall = neuroCalls[inspectEventsIndex];

  const prepareResult = normalizeStructuredContent(prepareCall.item.result, 'prepare tool result');
  const firstCommitPacket = normalizeStructuredContent(firstCommitCall.item.result, 'first commit tool result');
  const secondCommitPacket = normalizeStructuredContent(secondCommitCall.item.result, 'second commit tool result');
  const inspectStateResult = normalizeStructuredContent(inspectStateCall.item.result, 'inspect state tool result');
  const inspectEventsResult = normalizeStructuredContent(inspectEventsCall.item.result, 'inspect events tool result');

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

  assertBoundedPacket(firstCommitPacket, {
    sessionId,
    expectedDialogueCount: 1,
    ownContent: userTurnContent,
    requireOwnContent: true,
  });
  assertBoundedPacket(secondCommitPacket, {
    sessionId,
    expectedDialogueCount: 2,
    ownContent: assistantTurnContent,
    requireOwnContent: false,
  });

  const paths = sessionPaths(sessionId);
  await Promise.all([access(paths.sessionDir), access(paths.stateFile), access(paths.eventsFile), access(paths.dialogueFile)]).catch(() => {
    throw new Error(`Visible Codex flow did not persist the expected session files under ${path.relative(repoRoot, paths.sessionDir)}.`);
  });

  const [persistedState, persistedEvents, persistedDialogue] = await Promise.all([
    readJson(paths.stateFile, `state file for ${sessionId}`),
    readJsonLines(paths.eventsFile, `event log for ${sessionId}`),
    readJsonLines(paths.dialogueFile, `dialogue log for ${sessionId}`),
  ]);

  assert.equal(persistedEvents.length, 2, `Expected exactly two persisted events for ${sessionId}, got ${persistedEvents.length}.`);
  assert.equal(persistedDialogue.length, 2, `Expected exactly two persisted dialogue rows for ${sessionId}, got ${persistedDialogue.length}.`);
  assert.deepEqual(
    persistedDialogue.map((entry) => ({ role: entry.role, content: entry.content })),
    [
      { role: 'user', content: userTurnContent },
      { role: 'assistant', content: assistantTurnContent },
    ],
    'Persisted dialogue drifted from the visible Codex flow.',
  );

  const firstPersistedEvent = persistedEvents[0];
  const latestPersistedEvent = persistedEvents.at(-1);
  assertCondition(Boolean(latestPersistedEvent), 'Missing latest persisted event for visible Codex flow.');

  assert.equal(firstCommitPacket.eventAt, firstPersistedEvent.at, 'First commit packet does not match the first persisted event timestamp.');
  assert.equal(secondCommitPacket.eventAt, latestPersistedEvent.at, 'Second commit packet does not match the latest persisted event timestamp.');
  assert.deepEqual(firstCommitPacket.summary.recentNodeIds, firstPersistedEvent.chosenNodeIds);
  assert.deepEqual(secondCommitPacket.summary.recentNodeIds, latestPersistedEvent.chosenNodeIds);
  assert.equal(secondCommitPacket.summary.tickCount, persistedState.tickCount);
  assert.deepEqual(secondCommitPacket.summary.recentNodeIds, persistedState.recentNodes);

  assert.deepEqual(inspectStateResult, {
    sessionId,
    target: 'state',
    state: persistedState,
  });
  assert.deepEqual(inspectEventsResult, {
    sessionId,
    target: 'events',
    limit: 1,
    events: persistedEvents.slice(-1),
  });

  const cliState = runCliJson(['inspect', 'state', '--session', sessionId], `inspect state ${sessionId}`);
  const cliEvents = runCliJson(['inspect', 'events', '--session', sessionId, '-n', '1'], `inspect events ${sessionId}`);
  assert.deepEqual(cliState, persistedState, 'pnpm neuro inspect state drifted from persisted state.json.');
  assert.deepEqual(cliEvents, persistedEvents.slice(-1), 'pnpm neuro inspect events drifted from persisted events.jsonl.');
  assert.deepEqual(inspectStateResult.state, cliState, 'MCP inspect state drifted from pnpm neuro inspect state.');
  assert.deepEqual(inspectEventsResult.events, cliEvents, 'MCP inspect events drifted from pnpm neuro inspect events.');

  const currentSessions = await captureBaselineSessions();
  const newSessions = [...currentSessions].filter((entry) => !baselineSessions.has(entry));
  assert.deepEqual(newSessions, [sessionId], `Visible Codex flow created unexpected session directories: ${newSessions.join(', ') || '<none>'}.`);
  assertCondition(!currentSessions.has(straySessionId), `Unexpected stray verifier session appeared: ${straySessionId}.`);

  const finalMessage = events.findLast(
    (event) =>
      event &&
      typeof event === 'object' &&
      event.type === 'item.completed' &&
      event.item &&
      typeof event.item === 'object' &&
      event.item.type === 'agent_message',
  );
  assertCondition(Boolean(finalMessage?.item?.text), 'Codex did not emit a final agent message marker.');
  assert.equal(finalMessage.item.text.trim(), 'FLOW_OK', 'Codex did not finish the visible flow with the expected final marker.');

  return {
    neuroCallCount: neuroCalls.length,
    allowedProbeFailures: allowedProbeFailures.length,
    persistedEvents: persistedEvents.length,
    dialogueRows: persistedDialogue.length,
    latestEventAt: latestPersistedEvent.at,
    sessionDir: paths.sessionDir,
    prepareText: listTextContent(prepareCall.item.result),
  };
}

await access(builtServerEntrypoint).catch(() => {
  throw new Error(`Missing built entrypoint at ${path.relative(repoRoot, builtServerEntrypoint)}. Run pnpm run build first.`);
});

await ensureWordsFixture();
await cleanupFixtureSessions();
const baselineSessions = await captureBaselineSessions();
const artifactRoot = await mkdtemp(path.join(os.tmpdir(), 'neuro-codex-visible-flow-'));
let success = false;
let verificationResult = null;

try {
  const prompt = buildCodexPrompt();
  let lastRunResult = null;

  for (let attempt = 1; attempt <= maxCodexAttempts; attempt += 1) {
    await cleanupFixtureSessions();
    const runResult = runCodexExec(prompt);
    lastRunResult = runResult;
    await writeAttemptArtifacts(artifactRoot, attempt, prompt, runResult);

    if (runResult.timedOut && attempt < maxCodexAttempts) {
      continue;
    }

    if (runResult.timedOut) {
      throw new Error(
        `codex exec --json timed out twice while preserving the current HOME/auth state. Inspect ${artifactRoot} for both attempts.`,
      );
    }

    if (runResult.status !== 0) {
      const detail = [runResult.stderr.trim(), runResult.stdout.trim(), runResult.error].filter(Boolean).join(' | ');
      throw new Error(`codex exec --json failed with exit code ${runResult.status ?? 'null'}: ${detail || 'no output'}`);
    }

    verificationResult = await verifyVisibleFlowFromCodexTranscript(runResult.stdout, baselineSessions);
    success = true;
    break;
  }

  if (!success) {
    const detail = lastRunResult
      ? [lastRunResult.stderr.trim(), lastRunResult.stdout.trim(), lastRunResult.error].filter(Boolean).join(' | ')
      : 'no codex attempt ran';
    throw new Error(`Visible Codex flow did not reach a verifiable success state. ${detail}`);
  }

  console.log(
    `Verified Codex visible flow through neuro prepare/commit/inspect with stable session ${sessionId}, persisted parity under ${path.relative(repoRoot, verificationResult.sessionDir)}, pnpm neuro inspect agreement, and ${verificationResult.allowedProbeFailures} tolerated empty inspect probe failure(s).`,
  );
} finally {
  if (success) {
    await cleanupFixtureSessions();
    await rm(artifactRoot, { recursive: true, force: true });
  } else {
    await preserveSessionSnapshot(artifactRoot);
    console.error(`Preserved failing Codex transcript and fixture snapshot at ${artifactRoot}.`);
    console.error(`Preserved failing session directory at ${path.relative(repoRoot, sessionPaths(sessionId).sessionDir)}.`);
  }
}
