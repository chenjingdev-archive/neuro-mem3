import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimePaths, TickEvent } from '../core/types.js';

async function ensureParentDirectory(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

export async function appendEvent(paths: RuntimePaths, event: TickEvent): Promise<void> {
  await ensureParentDirectory(paths.eventsFile);
  await appendFile(paths.eventsFile, JSON.stringify(event) + '\n', 'utf8');
}

export async function readRecentEvents(paths: RuntimePaths, limit = 10): Promise<TickEvent[]> {
  try {
    const raw = await readFile(paths.eventsFile, 'utf8');
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as TickEvent)
      .slice(-limit);
  } catch {
    return [];
  }
}

export async function readAllEvents(paths: RuntimePaths): Promise<TickEvent[]> {
  return readRecentEvents(paths, Number.POSITIVE_INFINITY);
}
