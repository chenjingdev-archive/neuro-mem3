import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const builtServerEntrypoint = path.join(repoRoot, 'dist', 'mcp', 'server.js');
const expectedToolNames = ['commit', 'inspect', 'prepare'];

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function sessionPaths(rootDir, sessionId) {
  const sessionDir = path.join(rootDir, 'data', 'sessions', sessionId);
  return {
    sessionDir,
    stateFile: path.join(sessionDir, 'state.json'),
    eventsFile: path.join(sessionDir, 'events.jsonl'),
    dialogueFile: path.join(sessionDir, 'dialogue.jsonl'),
  };
}

async function createFixtureRoot() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-mcp-live-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');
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

async function readSessionFiles(rootDir, sessionId) {
  const paths = sessionPaths(rootDir, sessionId);
  const [stateText, eventsText, dialogueText] = await Promise.all([
    readFile(paths.stateFile, 'utf8'),
    readFile(paths.eventsFile, 'utf8'),
    readFile(paths.dialogueFile, 'utf8'),
  ]);

  return { stateText, eventsText, dialogueText };
}

function listTextContent(result) {
  return (result.content ?? [])
    .filter((item) => item.type === 'text')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function getStructuredResult(result, label) {
  if (result.isError) {
    throw new Error(`${label} unexpectedly failed: ${listTextContent(result) || 'no text content'}`);
  }

  if (!result.structuredContent || typeof result.structuredContent !== 'object') {
    throw new Error(`${label} did not provide structuredContent.`);
  }

  return result.structuredContent;
}

function expectToolFailure(result, label, expectedPattern) {
  if (!result.isError) {
    throw new Error(`${label} unexpectedly succeeded with structuredContent: ${JSON.stringify(result.structuredContent)}`);
  }

  const detail = listTextContent(result);
  if (!expectedPattern.test(detail)) {
    throw new Error(`${label} failed with unexpected detail: ${detail || '<empty>'}`);
  }
}

async function listAllTools(client) {
  const tools = [];
  let cursor;

  do {
    const response = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(...response.tools);
    cursor = response.nextCursor;
  } while (cursor);

  return tools;
}

function assertBoundedPacket(packet, { sessionId, expectedDialogueCount, ownContent, requireOwnContent = true }) {
  const topLevelKeys = Object.keys(packet).sort();
  assert.deepEqual(topLevelKeys, ['eventAt', 'question', 'recentStimuli', 'reflection', 'sessionId', 'summary']);
  assert.equal(packet.sessionId, sessionId, `Bounded packet sessionId drifted for ${sessionId}.`);
  assert.ok(Array.isArray(packet.recentStimuli) && packet.recentStimuli.length > 0, `Bounded packet for ${sessionId} is missing recentStimuli.`);

  for (const forbidden of ['state', 'stimuli', 'events', 'dialogue', 'rawValue', 'sensorId']) {
    assert.ok(!(forbidden in packet), `Bounded packet for ${sessionId} unexpectedly includes forbidden top-level field ${forbidden}.`);
  }

  for (const stimulus of packet.recentStimuli) {
    const keys = Object.keys(stimulus).sort();
    assert.deepEqual(keys, ['costTier', 'nodeId', 'stimulus', 'title']);
    assert.ok(!('rawValue' in stimulus), `Stimulus packet for ${sessionId} leaked rawValue.`);
    assert.ok(!('sensorId' in stimulus), `Stimulus packet for ${sessionId} leaked sensorId.`);
  }

  const summaryKeys = Object.keys(packet.summary).sort();
  assert.deepEqual(summaryKeys, ['activeTopic', 'dialogueCount', 'recentNodeIds', 'tickCount']);
  assert.equal(
    packet.summary.dialogueCount,
    expectedDialogueCount,
    `Expected dialogueCount=${expectedDialogueCount} for ${sessionId}, got ${packet.summary.dialogueCount}.`,
  );

  const serialized = JSON.stringify(packet);
  if (requireOwnContent) {
    assert.ok(serialized.includes(ownContent), `Bounded packet for ${sessionId} does not include its own visible turn.`);
  }
}

function assertNoCrossSessionLeak(label, sessionId, foreignSessionId, serialized, foreignContent) {
  assertCondition(
    !serialized.includes(foreignContent),
    `${label} for ${sessionId} leaked ${foreignSessionId} content: ${foreignContent}`,
  );
}

await access(builtServerEntrypoint).catch(() => {
  throw new Error(`Missing built entrypoint at ${path.relative(repoRoot, builtServerEntrypoint)}. Run pnpm run build first.`);
});

const fixtureRoot = await createFixtureRoot();
const preservedServerLog = path.join(fixtureRoot, 'mcp-server.stderr.log');
const freshSessionId = 'verify-mcp-fresh';
const alphaSessionId = 'verify-mcp-alpha';
const betaSessionId = 'verify-mcp-beta';

let success = false;
let serverStderr = '';
const transportErrors = [];
const transport = new StdioClientTransport({
  command: 'node',
  args: [builtServerEntrypoint],
  cwd: repoRoot,
  env: {
    NEURO_MEM_ROOT_DIR: fixtureRoot,
  },
  stderr: 'pipe',
});
const client = new Client({
  name: 'neuro-mem-mcp-verifier',
  version: '0.1.0',
});

transport.stderr?.on('data', (chunk) => {
  serverStderr += chunk.toString();
});
transport.onerror = (error) => {
  transportErrors.push(error instanceof Error ? error.message : String(error));
};

try {
  try {
    await client.connect(transport);
  } catch (error) {
    const detail = [serverStderr.trim(), ...transportErrors, error instanceof Error ? error.message : String(error)]
      .filter(Boolean)
      .join(' | ');
    throw new Error(
      `Failed to connect to node dist/mcp/server.js; this indicates a build/spawn regression or stdout protocol contamination. ${detail}`,
    );
  }

  const tools = await listAllTools(client);
  const toolNames = tools.map((tool) => tool.name).sort();
  assert.deepEqual(toolNames, expectedToolNames, `Expected tool list ${expectedToolNames.join(', ')}, got ${toolNames.join(', ')}.`);
  assert.equal(tools.length, 3, `Expected exactly three tools, got ${tools.length}.`);

  for (const tool of tools) {
    assert.ok(tool.inputSchema, `Tool ${tool.name} is missing inputSchema in listTools().`);
  }

  const freshPrepare = getStructuredResult(
    await client.callTool({
      name: 'prepare',
      arguments: { sessionId: freshSessionId },
    }),
    'prepare fresh session',
  );
  assert.deepEqual(freshPrepare, {
    sessionId: freshSessionId,
    hasContext: false,
    packet: null,
    summary: {
      tickCount: 0,
      activeTopic: 'sensor-driven context runtime',
      recentNodeIds: [],
      dialogueCount: 0,
    },
  });
  await assert.rejects(access(sessionPaths(fixtureRoot, freshSessionId).sessionDir));

  expectToolFailure(
    await client.callTool({
      name: 'prepare',
      arguments: { sessionId: '../escape' },
    }),
    'prepare invalid sessionId',
    /prepare|sessionId|path/i,
  );
  expectToolFailure(
    await client.callTool({
      name: 'commit',
      arguments: { sessionId: betaSessionId, role: 'system', content: 'bad role' },
    }),
    'commit invalid role',
    /commit|Invalid arguments|role/i,
  );
  expectToolFailure(
    await client.callTool({
      name: 'commit',
      arguments: { sessionId: betaSessionId, role: 'user', content: '   ' },
    }),
    'commit blank content',
    /commit|Invalid arguments|content/i,
  );
  expectToolFailure(
    await client.callTool({
      name: 'inspect',
      arguments: { sessionId: betaSessionId, target: 'events', limit: 0 },
    }),
    'inspect invalid limit',
    /inspect|Invalid arguments|limit/i,
  );
  await assert.rejects(access(sessionPaths(fixtureRoot, betaSessionId).sessionDir));

  const alphaFirstPacket = getStructuredResult(
    await client.callTool({
      name: 'commit',
      arguments: {
        sessionId: alphaSessionId,
        role: 'user',
        content: 'alpha first turn',
        createdAt: '2026-03-28T00:00:00.000Z',
      },
    }),
    'commit alpha first turn',
  );
  assertBoundedPacket(alphaFirstPacket, {
    sessionId: alphaSessionId,
    expectedDialogueCount: 1,
    ownContent: 'alpha first turn',
  });

  const alphaLatestPacket = getStructuredResult(
    await client.callTool({
      name: 'commit',
      arguments: {
        sessionId: alphaSessionId,
        role: 'assistant',
        content: 'alpha assistant reply',
        createdAt: '2026-03-28T00:01:01.000Z',
      },
    }),
    'commit alpha assistant turn',
  );
  assertBoundedPacket(alphaLatestPacket, {
    sessionId: alphaSessionId,
    expectedDialogueCount: 2,
    ownContent: 'alpha assistant reply',
    requireOwnContent: false,
  });

  const alphaFilesBeforeReadOnly = await readSessionFiles(fixtureRoot, alphaSessionId);
  const alphaPrepare = getStructuredResult(
    await client.callTool({
      name: 'prepare',
      arguments: { sessionId: alphaSessionId },
    }),
    'prepare alpha existing session',
  );
  const alphaInspectState = getStructuredResult(
    await client.callTool({
      name: 'inspect',
      arguments: { sessionId: alphaSessionId, target: 'state' },
    }),
    'inspect alpha state',
  );
  const alphaInspectEvents = getStructuredResult(
    await client.callTool({
      name: 'inspect',
      arguments: { sessionId: alphaSessionId, target: 'events', limit: 1 },
    }),
    'inspect alpha events',
  );
  const alphaPaths = sessionPaths(fixtureRoot, alphaSessionId);
  const [alphaStoredState, alphaPersistedEvents, alphaPersistedDialogue, alphaFilesAfterReadOnly] = await Promise.all([
    readJson(alphaPaths.stateFile, `state file for ${alphaSessionId}`),
    readJsonLines(alphaPaths.eventsFile, `event log for ${alphaSessionId}`),
    readJsonLines(alphaPaths.dialogueFile, `dialogue log for ${alphaSessionId}`),
    readSessionFiles(fixtureRoot, alphaSessionId),
  ]);

  assert.equal(alphaPrepare.hasContext, true);
  assert.deepEqual(alphaPrepare.packet, alphaLatestPacket);
  assert.deepEqual(alphaPrepare.summary, alphaLatestPacket.summary);
  assert.deepEqual(alphaInspectState, {
    sessionId: alphaSessionId,
    target: 'state',
    state: alphaStoredState,
  });
  assert.deepEqual(alphaInspectEvents, {
    sessionId: alphaSessionId,
    target: 'events',
    limit: 1,
    events: alphaPersistedEvents.slice(-1),
  });
  assert.equal(alphaPersistedDialogue.length, 2, `Expected two persisted dialogue rows for ${alphaSessionId}.`);
  assert.equal(alphaPersistedDialogue.at(-1)?.content, 'alpha assistant reply');
  assert.deepEqual(alphaFilesAfterReadOnly, alphaFilesBeforeReadOnly);

  const betaPacket = getStructuredResult(
    await client.callTool({
      name: 'commit',
      arguments: {
        sessionId: betaSessionId,
        role: 'assistant',
        content: 'beta stays isolated',
        createdAt: '2026-03-28T00:01:02.000Z',
      },
    }),
    'commit beta assistant turn',
  );
  assertBoundedPacket(betaPacket, {
    sessionId: betaSessionId,
    expectedDialogueCount: 1,
    ownContent: 'beta stays isolated',
  });

  const betaPrepare = getStructuredResult(
    await client.callTool({
      name: 'prepare',
      arguments: { sessionId: betaSessionId },
    }),
    'prepare beta existing session',
  );
  const betaInspectEvents = getStructuredResult(
    await client.callTool({
      name: 'inspect',
      arguments: { sessionId: betaSessionId, target: 'events', limit: 1 },
    }),
    'inspect beta events',
  );

  assert.deepEqual(alphaPrepare.packet, alphaLatestPacket);
  assert.deepEqual(betaPrepare.packet, betaPacket);
  assert.equal(alphaInspectEvents.events.length, 1);
  assert.equal(betaInspectEvents.events.length, 1);

  const alphaSerialized = JSON.stringify({ alphaPrepare, alphaInspectState, alphaInspectEvents, alphaFilesAfterReadOnly });
  const betaSerialized = JSON.stringify({ betaPrepare, betaInspectEvents, betaPacket });
  assertNoCrossSessionLeak('alpha MCP payloads', alphaSessionId, betaSessionId, alphaSerialized, 'beta stays isolated');
  assertNoCrossSessionLeak('beta MCP payloads', betaSessionId, alphaSessionId, betaSerialized, 'alpha assistant reply');

  success = true;
  console.log(
    `Verified built stdio MCP discovery, fresh prepare no-write behavior, invalid-input failures, commit/inspect parity, assistant commits, and alpha/beta isolation against ${path.relative(repoRoot, builtServerEntrypoint)}.`,
  );
} finally {
  try {
    await transport.close();
  } catch {
    // ignore close errors during verification cleanup
  }

  if (success) {
    await rm(fixtureRoot, { recursive: true, force: true });
  } else {
    if (serverStderr.trim().length > 0) {
      await writeFile(preservedServerLog, serverStderr, 'utf8');
      console.error(`Preserved server stderr at ${preservedServerLog}.`);
    }
    console.error(`Preserved failing MCP fixtures at ${fixtureRoot}.`);
  }
}
