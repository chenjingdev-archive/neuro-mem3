import { appendFile, readFile } from 'node:fs/promises';
import type { RuntimePaths, TickEvent } from '../core/types.js';

export async function appendEvent(paths: RuntimePaths, event: TickEvent): Promise<void> {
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
