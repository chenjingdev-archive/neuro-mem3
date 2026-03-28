import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimePaths, WeatherStoreRecord } from '../core/types.js';

export function createDefaultWeatherMetadata(): WeatherStoreRecord['metadata'] {
  return {
    lastSuccessAt: null,
    lastFailureAt: null,
    failureReason: null,
    retryAfter: null,
    consecutiveFailures: 0,
  };
}

export function createDefaultWeatherRecord(): WeatherStoreRecord {
  return {
    config: null,
    snapshot: null,
    metadata: createDefaultWeatherMetadata(),
  };
}

async function ensureParentDirectory(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

export async function loadWeatherRecord(paths: RuntimePaths): Promise<WeatherStoreRecord> {
  try {
    const raw = await readFile(paths.weatherFile, 'utf8');
    return JSON.parse(raw) as WeatherStoreRecord;
  } catch {
    return createDefaultWeatherRecord();
  }
}

export async function saveWeatherRecord(paths: RuntimePaths, record: WeatherStoreRecord): Promise<void> {
  await ensureParentDirectory(paths.weatherFile);
  await writeFile(paths.weatherFile, JSON.stringify(record, null, 2) + '\n', 'utf8');
}
