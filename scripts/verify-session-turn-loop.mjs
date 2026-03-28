import { spawnSync } from 'node:child_process';
import { access, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const sessionsRoot = path.join(repoRoot, 'data', 'sessions');
const legacyTopLevelFiles = [
  path.join(repoRoot, 'data', 'state.json'),
  path.join(repoRoot, 'data', 'events.jsonl'),
  path.join(repoRoot, 'data', 'dialogue.jsonl'),
];

const sessionCases = [
  {
    sessionId: 'verify-session-turn-loop-alpha',
    content: 'alpha keeps its own session lane',
  },
  {
    sessionId: 'verify-session-turn-loop-beta',
    content: 'beta keeps its own session lane',
  },
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function runCli(args, label) {
  const result = spawnSync('pnpm', ['exec', 'tsx', 'src/cli.ts', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });

  return result;
}

function runCliJson(args, label) {
  const result = runCli(args, label);

  if (result.status !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || 'no output';
    throw new Error(`CLI ${label} failed with exit code ${result.status}: ${detail}`);
  }

  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`CLI ${label} returned malformed JSON: ${result.stdout.trim()}`);
  }
}

function expectCliFailure(args, label, expectedPattern) {
  const result = runCli(args, label);

  if (result.status === 0) {
    throw new Error(`Expected ${label} to fail, but it succeeded with output: ${result.stdout.trim()}`);
  }

  const combined = `${result.stdout}\n${result.stderr}`.trim();
  if (!expectedPattern.test(combined)) {
    throw new Error(`Expected ${label} to mention ${expectedPattern}, but got: ${combined}`);
  }
}

function sessionPaths(sessionId) {
  const sessionDir = path.join(sessionsRoot, sessionId);
  return {
    sessionDir,
    stateFile: path.join(sessionDir, 'state.json'),
    eventsFile: path.join(sessionDir, 'events.jsonl'),
    dialogueFile: path.join(sessionDir, 'dialogue.jsonl'),
  };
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

function assertBoundedPacket(packet, sessionId, ownContent) {
  const topLevelKeys = Object.keys(packet).sort();
  assert(
    JSON.stringify(topLevelKeys) === JSON.stringify(['eventAt', 'question', 'recentStimuli', 'reflection', 'sessionId', 'summary']),
    `Bounded packet for ${sessionId} drifted. Expected only eventAt/question/recentStimuli/reflection/sessionId/summary, got ${topLevelKeys.join(', ')}.`,
  );

  assert(packet.sessionId === sessionId, `Bounded packet sessionId drifted for ${sessionId}: ${packet.sessionId}`);
  assert(Array.isArray(packet.recentStimuli) && packet.recentStimuli.length > 0, `Bounded packet for ${sessionId} is missing recentStimuli.`);

  for (const forbidden of ['state', 'stimuli', 'events', 'dialogue', 'rawValue', 'sensorId']) {
    assert(!(forbidden in packet), `Bounded packet for ${sessionId} unexpectedly includes forbidden top-level field ${forbidden}.`);
  }

  for (const stimulus of packet.recentStimuli) {
    const keys = Object.keys(stimulus).sort();
    assert(
      JSON.stringify(keys) === JSON.stringify(['costTier', 'nodeId', 'stimulus', 'title']),
      `Stimulus packet for ${sessionId} drifted. Got fields ${keys.join(', ')}.`,
    );
    assert(!('rawValue' in stimulus), `Stimulus packet for ${sessionId} leaked rawValue.`);
    assert(!('sensorId' in stimulus), `Stimulus packet for ${sessionId} leaked sensorId.`);
  }

  const summaryKeys = Object.keys(packet.summary).sort();
  assert(
    JSON.stringify(summaryKeys) === JSON.stringify(['activeTopic', 'dialogueCount', 'recentNodeIds', 'tickCount']),
    `Packet summary for ${sessionId} drifted. Got fields ${summaryKeys.join(', ')}.`,
  );
  assert(packet.summary.dialogueCount === 1, `Expected dialogueCount=1 for ${sessionId}, got ${packet.summary.dialogueCount}.`);

  const serialized = JSON.stringify(packet);
  assert(serialized.includes(ownContent), `Bounded packet for ${sessionId} does not include its own visible turn.`);
}

function assertNoCrossSessionLeak(label, sessionId, foreignSessionId, serialized, foreignContent) {
  assert(
    !serialized.includes(foreignContent),
    `${label} for ${sessionId} leaked ${foreignSessionId} content: ${foreignContent}`,
  );
}

async function assertLegacyTopLevelFilesDidNotAppear(beforeStates) {
  for (const filePath of legacyTopLevelFiles) {
    let existsAfter = true;
    try {
      await access(filePath);
    } catch {
      existsAfter = false;
    }

    if (!beforeStates.get(filePath) && existsAfter) {
      throw new Error(`Legacy singleton runtime file unexpectedly appeared during live verification: ${path.relative(repoRoot, filePath)}`);
    }
  }
}

let success = false;

try {
  const legacyPresenceBefore = new Map();
  for (const filePath of legacyTopLevelFiles) {
    try {
      await access(filePath);
      legacyPresenceBefore.set(filePath, true);
    } catch {
      legacyPresenceBefore.set(filePath, false);
    }
  }

  for (const { sessionId } of sessionCases) {
    await rm(sessionPaths(sessionId).sessionDir, { recursive: true, force: true });
  }

  expectCliFailure(['turn', '--session', '../escape', 'invalid session probe'], 'invalid session rejection', /sessionId|session path/i);

  const packets = new Map();
  const states = new Map();
  const events = new Map();
  const dialogues = new Map();
  const persistedFiles = new Map();

  for (const { sessionId, content } of sessionCases) {
    const packet = runCliJson(['turn', '--session', sessionId, content], `turn ${sessionId}`);
    const inspectedState = runCliJson(['inspect', 'state', '--session', sessionId], `inspect state ${sessionId}`);
    const inspectedEvents = runCliJson(['inspect', 'events', '--session', sessionId, '-n', '1'], `inspect events ${sessionId}`);
    const paths = sessionPaths(sessionId);

    await access(paths.sessionDir);
    await access(paths.stateFile);
    await access(paths.eventsFile);
    await access(paths.dialogueFile);

    const persistedState = await readJson(paths.stateFile, `state file for ${sessionId}`);
    const persistedEvents = await readJsonLines(paths.eventsFile, `event log for ${sessionId}`);
    const persistedDialogue = await readJsonLines(paths.dialogueFile, `dialogue log for ${sessionId}`);

    assertBoundedPacket(packet, sessionId, content);
    assert(Array.isArray(inspectedEvents) && inspectedEvents.length === 1, `Expected one inspected event for ${sessionId}, got ${inspectedEvents.length}.`);
    assert(persistedEvents.length === 1, `Expected one persisted event for ${sessionId}, got ${persistedEvents.length}.`);
    assert(persistedDialogue.length === 1, `Expected one persisted dialogue row for ${sessionId}, got ${persistedDialogue.length}.`);
    assert(persistedDialogue[0]?.content === content, `Dialogue file for ${sessionId} did not persist its own visible turn.`);
    assert(packet.summary.tickCount === persistedState.tickCount, `Packet tickCount for ${sessionId} does not match persisted state.`);
    assert(packet.summary.tickCount === inspectedState.tickCount, `Packet tickCount for ${sessionId} does not match inspect state output.`);
    assert(JSON.stringify(packet.summary.recentNodeIds) === JSON.stringify(persistedEvents[0]?.chosenNodeIds), `Packet recentNodeIds for ${sessionId} do not match persisted event.`);
    assert(JSON.stringify(packet.summary.recentNodeIds) === JSON.stringify(inspectedEvents[0]?.chosenNodeIds), `Packet recentNodeIds for ${sessionId} do not match inspect events output.`);
    assert(packet.reflection === persistedEvents[0]?.reflection, `Packet reflection for ${sessionId} does not match persisted event.`);
    assert(packet.question === persistedEvents[0]?.question, `Packet question for ${sessionId} does not match persisted event.`);
    assert(packet.recentStimuli.length === persistedEvents[0]?.stimuli?.length, `Packet recentStimuli length for ${sessionId} does not match persisted event stimuli.`);

    packets.set(sessionId, packet);
    states.set(sessionId, inspectedState);
    events.set(sessionId, inspectedEvents);
    dialogues.set(sessionId, persistedDialogue);
    persistedFiles.set(sessionId, {
      stateText: await readFile(paths.stateFile, 'utf8'),
      eventsText: await readFile(paths.eventsFile, 'utf8'),
      dialogueText: await readFile(paths.dialogueFile, 'utf8'),
      paths,
    });
  }

  const [alphaCase, betaCase] = sessionCases;
  const alphaPacket = packets.get(alphaCase.sessionId);
  const betaPacket = packets.get(betaCase.sessionId);
  const alphaFiles = persistedFiles.get(alphaCase.sessionId);
  const betaFiles = persistedFiles.get(betaCase.sessionId);

  assert(alphaPacket, 'Missing alpha packet after live verification.');
  assert(betaPacket, 'Missing beta packet after live verification.');
  assert(alphaFiles, 'Missing alpha persisted file snapshot after live verification.');
  assert(betaFiles, 'Missing beta persisted file snapshot after live verification.');

  assertNoCrossSessionLeak('bounded packet', alphaCase.sessionId, betaCase.sessionId, JSON.stringify(alphaPacket), betaCase.content);
  assertNoCrossSessionLeak('bounded packet', betaCase.sessionId, alphaCase.sessionId, JSON.stringify(betaPacket), alphaCase.content);
  assertNoCrossSessionLeak('inspect state', alphaCase.sessionId, betaCase.sessionId, JSON.stringify(states.get(alphaCase.sessionId)), betaCase.content);
  assertNoCrossSessionLeak('inspect state', betaCase.sessionId, alphaCase.sessionId, JSON.stringify(states.get(betaCase.sessionId)), alphaCase.content);
  assertNoCrossSessionLeak('inspect events', alphaCase.sessionId, betaCase.sessionId, JSON.stringify(events.get(alphaCase.sessionId)), betaCase.content);
  assertNoCrossSessionLeak('inspect events', betaCase.sessionId, alphaCase.sessionId, JSON.stringify(events.get(betaCase.sessionId)), alphaCase.content);
  assertNoCrossSessionLeak('persisted state file', alphaCase.sessionId, betaCase.sessionId, alphaFiles.stateText, betaCase.content);
  assertNoCrossSessionLeak('persisted state file', betaCase.sessionId, alphaCase.sessionId, betaFiles.stateText, alphaCase.content);
  assertNoCrossSessionLeak('persisted event log', alphaCase.sessionId, betaCase.sessionId, alphaFiles.eventsText, betaCase.content);
  assertNoCrossSessionLeak('persisted event log', betaCase.sessionId, alphaCase.sessionId, betaFiles.eventsText, alphaCase.content);
  assertNoCrossSessionLeak('persisted dialogue log', alphaCase.sessionId, betaCase.sessionId, alphaFiles.dialogueText, betaCase.content);
  assertNoCrossSessionLeak('persisted dialogue log', betaCase.sessionId, alphaCase.sessionId, betaFiles.dialogueText, alphaCase.content);

  await assertLegacyTopLevelFilesDidNotAppear(legacyPresenceBefore);

  success = true;
  console.log(
    `Verified invalid session rejection, isolated runtime artifacts under data/sessions/, inspect parity, and bounded ContextPacket output for ${alphaCase.sessionId} and ${betaCase.sessionId}.`,
  );
} finally {
  if (success) {
    for (const { sessionId } of sessionCases) {
      await rm(sessionPaths(sessionId).sessionDir, { recursive: true, force: true });
    }
  } else {
    for (const { sessionId } of sessionCases) {
      const { sessionDir } = sessionPaths(sessionId);
      console.error(`Preserved failing fixtures for inspection at ${path.relative(repoRoot, sessionDir)}.`);
    }
  }
}
