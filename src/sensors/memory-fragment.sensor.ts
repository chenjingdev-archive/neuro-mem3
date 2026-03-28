import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeContext, RuntimePaths, SensorDefinition } from '../core/types.js';
import { listDailyDigests } from '../storage/daily-memory-store.js';

const MAX_FRAGMENT_LENGTH = 140;
const MIN_FRAGMENT_LENGTH = 8;
const NOISY_DAILY_PREFIXES = ['session:', 'ticks:', 'dialogue residue:', 'recurring nodes:'];

type MemoryCandidate = {
  text: string;
  mtimeMs: number;
  score: number;
};

type MemorySource = {
  raw: string;
  mtimeMs: number;
};

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function stripMarkdownPrefix(text: string): string {
  return text.replace(/^[>#*\-\s]+/, '').trim();
}

function clampFragment(text: string): string {
  const compact = normalizeWhitespace(text);
  if (compact.length <= MAX_FRAGMENT_LENGTH) {
    return compact;
  }

  return `${compact.slice(0, MAX_FRAGMENT_LENGTH - 1).trimEnd()}…`;
}

function tokenize(text: string): string[] {
  return [...new Set(
    normalizeWhitespace(text)
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .map((token) => token.trim())
      .filter((token) => token.length >= 2),
  )];
}

function countOverlap(tokens: string[], otherTokens: string[]): number {
  const other = new Set(otherTokens);
  return tokens.filter((token) => other.has(token)).length;
}

function extractCandidateSpans(rawText: string): string[] {
  return rawText
    .replace(/\r/g, '')
    .split(/\n+/)
    .flatMap((line) => stripMarkdownPrefix(line).split(/(?<=[.!?])\s+/u))
    .map((span) => normalizeWhitespace(span))
    .filter((span) => span.length >= MIN_FRAGMENT_LENGTH)
    .filter((span) => {
      const normalized = span.toLowerCase();
      return !NOISY_DAILY_PREFIXES.some((prefix) => normalized.startsWith(prefix));
    });
}

function scoreCandidate(text: string, recencyRank: number, topicTokens: string[], dialogueTokens: string[]): number {
  const tokens = tokenize(text);
  const topicOverlap = countOverlap(tokens, topicTokens);
  const dialogueOverlap = countOverlap(tokens, dialogueTokens);

  if (topicOverlap === 0 && dialogueOverlap === 0) {
    return 0;
  }

  const recencyBonus = 1 / (recencyRank + 1);
  return topicOverlap * 3 + dialogueOverlap * 2 + recencyBonus;
}

async function readMarkdownSources(memoriesDir: string): Promise<MemorySource[]> {
  let entries;
  try {
    entries = await readdir(memoriesDir, { withFileTypes: true });
  } catch {
    return [];
  }

  return Promise.all(
    entries
      .filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === '.md')
      .map(async (entry) => {
        const filePath = path.join(memoriesDir, entry.name);
        const [raw, fileStat] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)]);
        return {
          raw,
          mtimeMs: fileStat.mtimeMs,
        };
      }),
  );
}

async function readSessionDailySources(paths: RuntimePaths): Promise<MemorySource[]> {
  const digests = await listDailyDigests(paths);
  return digests.map((digest) => ({
    raw: digest.content,
    mtimeMs: new Date(digest.updatedAt).getTime(),
  }));
}

async function readMemoryCandidates(paths: RuntimePaths, topicTokens: string[], dialogueTokens: string[]): Promise<MemoryCandidate[]> {
  const sourceFiles = [
    ...(await readMarkdownSources(paths.memoriesDir)),
    ...(await readSessionDailySources(paths)),
  ].sort((left, right) => right.mtimeMs - left.mtimeMs);

  return sourceFiles.flatMap((file, index) =>
    extractCandidateSpans(file.raw)
      .map((text) => ({
        text: clampFragment(text),
        mtimeMs: file.mtimeMs,
        score: scoreCandidate(text, index, topicTokens, dialogueTokens),
      }))
      .filter((candidate) => candidate.score > 0),
  );
}

function pickBestCandidate(candidates: MemoryCandidate[]): MemoryCandidate | null {
  if (candidates.length === 0) {
    return null;
  }

  return candidates.sort((left, right) => right.score - left.score || right.mtimeMs - left.mtimeMs)[0] ?? null;
}

export const memoryFragmentSensor: SensorDefinition = {
  id: 'memory-fragment',
  costTier: 'medium',
  minIntervalMinutes: 15,
  cacheable: false,
  get: async (context: RuntimeContext) => {
    const activeTopic = normalizeWhitespace(context.state.activeTopic);
    if (activeTopic.length < 3) {
      return null;
    }

    const topicTokens = tokenize(activeTopic);
    const dialogueTokens = tokenize(context.dialogue.slice(-5).map((message) => message.content).join(' '));
    const candidates = await readMemoryCandidates(context.paths, topicTokens, dialogueTokens);
    const best = pickBestCandidate(candidates);

    if (!best) {
      return null;
    }

    return {
      sensorId: 'memory-fragment',
      observedAt: context.now.toISOString(),
      value: best.text,
    };
  },
};
