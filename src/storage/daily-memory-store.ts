import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getSessionDailyDigestFile, validateLocalDay } from '../core/paths.js';
import type { DailyDigestRecord, RuntimePaths } from '../core/types.js';

async function ensureParentDirectory(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

function toRelativePath(paths: RuntimePaths, filePath: string): string {
  return path.relative(paths.rootDir, filePath).replace(/\\/g, '/');
}

export async function writeDailyDigest(paths: RuntimePaths, localDay: string, content: string): Promise<DailyDigestRecord> {
  const safeLocalDay = validateLocalDay(localDay);
  const filePath = getSessionDailyDigestFile(paths, safeLocalDay);
  await ensureParentDirectory(filePath);
  await writeFile(filePath, content, 'utf8');
  const fileStat = await stat(filePath);

  return {
    localDay: safeLocalDay,
    filePath,
    relativePath: toRelativePath(paths, filePath),
    content,
    updatedAt: fileStat.mtime.toISOString(),
  };
}

export async function readDailyDigest(paths: RuntimePaths, localDay: string): Promise<DailyDigestRecord | null> {
  const safeLocalDay = validateLocalDay(localDay);
  const filePath = getSessionDailyDigestFile(paths, safeLocalDay);

  try {
    const [content, fileStat] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)]);
    return {
      localDay: safeLocalDay,
      filePath,
      relativePath: toRelativePath(paths, filePath),
      content,
      updatedAt: fileStat.mtime.toISOString(),
    };
  } catch {
    return null;
  }
}

export async function listDailyDigests(paths: RuntimePaths): Promise<DailyDigestRecord[]> {
  let entries;
  try {
    entries = await readdir(paths.sessionDailyMemoriesDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const digests = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === '.md')
      .map(async (entry) => {
        const localDay = validateLocalDay(path.basename(entry.name, '.md'));
        return readDailyDigest(paths, localDay);
      }),
  );

  return digests
    .filter((digest): digest is DailyDigestRecord => digest !== null)
    .sort((left, right) => right.localDay.localeCompare(left.localDay));
}
