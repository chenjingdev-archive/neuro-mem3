import { getRuntimePaths } from './paths.js';
import type {
  DailyCompressionResult,
  DialogueMessage,
  RuntimePaths,
  RuntimeState,
  TickEvent,
} from './types.js';
import { loadDialogue } from '../storage/dialogue-store.js';
import { readAllEvents } from '../storage/event-log.js';
import { loadState, saveState } from '../storage/state-store.js';
import { writeDailyDigest } from '../storage/daily-memory-store.js';

const MAX_DIGEST_LENGTH = 700;
const MAX_DIALOGUE_RESIDUE_LENGTH = 160;
const MAX_STIMULUS_LINE_LENGTH = 120;
const MAX_QUESTION_LENGTH = 90;

type RunDailyCompressionForSessionInput = {
  paths: RuntimePaths;
  state: RuntimeState;
  events: TickEvent[];
  dialogue: DialogueMessage[];
  now?: Date;
  force?: boolean;
};

export type RunDailyCompressionOptions = {
  rootDir?: string;
  now?: Date;
  force?: boolean;
};

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function clamp(value: string, maxLength: number): string {
  const compact = normalizeWhitespace(value);
  if (compact.length <= maxLength) {
    return compact;
  }

  return `${compact.slice(0, maxLength - 1).trimEnd()}…`;
}

function toLocalDay(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function filterEventsForLocalDay(events: TickEvent[], localDay: string): TickEvent[] {
  return events.filter((event) => toLocalDay(new Date(event.at)) === localDay);
}

function filterDialogueForLocalDay(dialogue: DialogueMessage[], localDay: string): DialogueMessage[] {
  return dialogue.filter((message) => toLocalDay(new Date(message.createdAt)) === localDay);
}

function formatRecurringNodes(events: TickEvent[]): string {
  const counts = new Map<string, number>();
  for (const event of events) {
    for (const nodeId of event.chosenNodeIds) {
      counts.set(nodeId, (counts.get(nodeId) ?? 0) + 1);
    }
  }

  const ordered = [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 4)
    .map(([nodeId, count]) => `${nodeId}×${count}`);

  return ordered.length > 0 ? ordered.join(', ') : '없음';
}

function formatQuestion(events: TickEvent[]): string {
  const latestQuestion = [...events]
    .reverse()
    .map((event) => event.question)
    .find((question) => typeof question === 'string' && normalizeWhitespace(question).length > 0);

  return latestQuestion ? clamp(latestQuestion, MAX_QUESTION_LENGTH) : '없음';
}

function formatDialogueResidue(dialogue: DialogueMessage[]): string {
  const residue = dialogue.slice(-2).map((message) => `${message.role}: ${message.content}`).join(' | ');
  return residue.length > 0 ? clamp(residue, MAX_DIALOGUE_RESIDUE_LENGTH) : '없음';
}

function formatNotableStimuli(events: TickEvent[]): string {
  const snippets = [...events]
    .flatMap((event) => event.stimuli)
    .filter((stimulus) => stimulus.nodeId !== 'silence')
    .map((stimulus) => `${stimulus.nodeId}: ${stimulus.rawValue}`)
    .filter((snippet, index, all) => all.indexOf(snippet) === index)
    .slice(-3)
    .map((snippet) => clamp(snippet, MAX_STIMULUS_LINE_LENGTH));

  return snippets.length > 0 ? snippets.join(' | ') : '없음';
}

export function buildDailyCompressionDigest(
  paths: RuntimePaths,
  state: RuntimeState,
  events: TickEvent[],
  dialogue: DialogueMessage[],
  localDay: string,
): string {
  const lines = [
    `# Daily compression — ${localDay}`,
    '',
    `- session: ${paths.sessionId}`,
    `- ticks: ${events.length}`,
    `- active topic: ${clamp(state.activeTopic, 120) || '없음'}`,
    `- recurring nodes: ${formatRecurringNodes(events)}`,
    `- carried question: ${formatQuestion(events)}`,
    `- dialogue residue: ${formatDialogueResidue(dialogue)}`,
    `- notable stimuli: ${formatNotableStimuli(events)}`,
  ];

  const digest = lines.join('\n');
  return digest.length <= MAX_DIGEST_LENGTH ? digest : `${digest.slice(0, MAX_DIGEST_LENGTH - 1).trimEnd()}…`;
}

function nextDailyCompressionState(previous: RuntimeState['dailyCompression'], localDay: string, digestRelativePath: string, now: Date) {
  return {
    ...previous,
    lastCompressedLocalDay: localDay,
    lastCompressedAt: now.toISOString(),
    lastDigestRelativePath: digestRelativePath,
  };
}

export async function runDailyCompressionForSession({
  paths,
  state,
  events,
  dialogue,
  now = new Date(),
  force = false,
}: RunDailyCompressionForSessionInput): Promise<DailyCompressionResult> {
  const localDay = toLocalDay(now);
  const dayEvents = filterEventsForLocalDay(events, localDay);
  const dayDialogue = filterDialogueForLocalDay(dialogue, localDay);
  const previousLedger = state.dailyCompression ?? {
    lastCompressedLocalDay: null,
    lastCompressedAt: null,
    lastDigestRelativePath: null,
  };

  if (!force && previousLedger.lastCompressedLocalDay === localDay) {
    return {
      sessionId: paths.sessionId,
      localDay,
      written: false,
      skippedReason: 'already-compressed',
      digestPath: previousLedger.lastDigestRelativePath,
      sourceEventCount: dayEvents.length,
      dialogueCount: dayDialogue.length,
      lastCompressedAt: previousLedger.lastCompressedAt,
    };
  }

  if (dayEvents.length === 0) {
    return {
      sessionId: paths.sessionId,
      localDay,
      written: false,
      skippedReason: 'no-events',
      digestPath: null,
      sourceEventCount: 0,
      dialogueCount: dayDialogue.length,
      lastCompressedAt: previousLedger.lastCompressedAt,
    };
  }

  const digest = buildDailyCompressionDigest(paths, state, dayEvents, dayDialogue, localDay);
  const storedDigest = await writeDailyDigest(paths, localDay, `${digest}\n`);

  await saveState(paths, {
    ...state,
    dailyCompression: nextDailyCompressionState(state.dailyCompression, localDay, storedDigest.relativePath, now),
  });

  return {
    sessionId: paths.sessionId,
    localDay,
    written: true,
    skippedReason: null,
    digestPath: storedDigest.relativePath,
    sourceEventCount: dayEvents.length,
    dialogueCount: dayDialogue.length,
    lastCompressedAt: now.toISOString(),
  };
}

export async function runDailyCompression(
  sessionId?: string,
  options: RunDailyCompressionOptions = {},
): Promise<DailyCompressionResult> {
  const paths = getRuntimePaths(sessionId, { rootDir: options.rootDir });
  const [state, events, dialogue] = await Promise.all([
    loadState(paths),
    readAllEvents(paths),
    loadDialogue(paths),
  ]);

  return runDailyCompressionForSession({
    paths,
    state,
    events,
    dialogue,
    now: options.now,
    force: options.force,
  });
}
