import { execFile } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import type { RuntimeContext, SensorDefinition, WorkspaceSnapshot } from '../core/types.js';

const execFileAsync = promisify(execFile);
const MEANINGFUL_PATH_PREFIXES = ['README.md', 'src/', 'scripts/', 'data/memories/', 'data/words.txt'];
const IGNORED_PATH_PREFIXES = ['.gsd/', 'dist/', 'node_modules/', 'coverage/', 'tmp/', 'data/sessions/'];
const IGNORED_FILE_NAMES = ['.DS_Store'];
const MAX_DIGEST_PATHS = 3;

type WorkspaceStatus = {
  changedFiles: string[];
  untrackedFiles: string[];
};

type WorkspaceChangeDependencies = {
  runGitStatus?: (rootDir: string) => Promise<WorkspaceStatus>;
  scanFilesystem?: (rootDir: string, lastObservedAt: string | null) => Promise<string[]>;
};

export type WorkspaceChangeObservation = {
  snapshot: WorkspaceSnapshot;
  digest: string | null;
  usedFilesystemFallback: boolean;
};

function normalizeRelativePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

function isIgnoredPath(filePath: string): boolean {
  const normalized = normalizeRelativePath(filePath);
  const baseName = path.basename(normalized);

  if (IGNORED_FILE_NAMES.includes(baseName)) {
    return true;
  }

  return IGNORED_PATH_PREFIXES.some((prefix) => normalized === prefix.slice(0, -1) || normalized.startsWith(prefix));
}

function isMeaningfulPath(filePath: string): boolean {
  const normalized = normalizeRelativePath(filePath);
  return MEANINGFUL_PATH_PREFIXES.some((prefix) => normalized === prefix.replace(/\/$/, '') || normalized.startsWith(prefix));
}

function uniqueSorted(paths: string[]): string[] {
  return [...new Set(paths.map(normalizeRelativePath))].sort((left, right) => left.localeCompare(right));
}

export function normalizeWorkspaceSnapshot(snapshot: WorkspaceSnapshot): WorkspaceSnapshot {
  return {
    changedFiles: uniqueSorted(snapshot.changedFiles).filter((filePath) => isMeaningfulPath(filePath) && !isIgnoredPath(filePath)),
    untrackedFiles: uniqueSorted(snapshot.untrackedFiles).filter((filePath) => isMeaningfulPath(filePath) && !isIgnoredPath(filePath)),
    lastObservedAt: snapshot.lastObservedAt,
  };
}

function snapshotsMatch(left: WorkspaceSnapshot, right: WorkspaceSnapshot): boolean {
  return JSON.stringify(left.changedFiles) === JSON.stringify(right.changedFiles)
    && JSON.stringify(left.untrackedFiles) === JSON.stringify(right.untrackedFiles);
}

export function buildWorkspaceDigest(snapshot: WorkspaceSnapshot): string | null {
  const representativePaths = [...snapshot.changedFiles, ...snapshot.untrackedFiles].slice(0, MAX_DIGEST_PATHS);

  if (representativePaths.length === 0) {
    return null;
  }

  return `tracked=${snapshot.changedFiles.length}; untracked=${snapshot.untrackedFiles.length}; paths=${representativePaths.join(', ')}`;
}

async function scanMeaningfulFiles(rootDir: string, relativePath: string): Promise<string[]> {
  const absolutePath = path.join(rootDir, relativePath);
  const entries = await readdir(absolutePath, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const entryRelativePath = normalizeRelativePath(path.join(relativePath, entry.name));

    if (isIgnoredPath(entryRelativePath)) {
      continue;
    }

    if (entry.isDirectory()) {
      results.push(...await scanMeaningfulFiles(rootDir, entryRelativePath));
      continue;
    }

    if (entry.isFile()) {
      results.push(entryRelativePath);
    }
  }

  return results;
}

export async function scanWorkspaceFilesystem(rootDir: string, lastObservedAt: string | null): Promise<string[]> {
  if (!lastObservedAt) {
    return [];
  }

  const cutoffTime = new Date(lastObservedAt).getTime();
  const results: string[] = [];

  for (const relativeRoot of MEANINGFUL_PATH_PREFIXES) {
    const normalizedRoot = relativeRoot.replace(/\/$/, '');
    const absoluteRoot = path.join(rootDir, normalizedRoot);

    try {
      const fileStat = await stat(absoluteRoot);
      if (fileStat.isFile()) {
        if (fileStat.mtimeMs > cutoffTime && !isIgnoredPath(normalizedRoot)) {
          results.push(normalizedRoot);
        }
        continue;
      }

      if (fileStat.isDirectory()) {
        const files = await scanMeaningfulFiles(rootDir, normalizedRoot);
        for (const filePath of files) {
          try {
            const entryStat = await stat(path.join(rootDir, filePath));
            if (entryStat.mtimeMs > cutoffTime) {
              results.push(filePath);
            }
          } catch {
            // skip unreadable files and continue scanning the rest
          }
        }
      }
    } catch {
      // missing optional roots are normal
    }
  }

  return uniqueSorted(results).filter((filePath) => isMeaningfulPath(filePath) && !isIgnoredPath(filePath));
}

export async function readGitWorkspaceStatus(rootDir: string): Promise<WorkspaceStatus> {
  const { stdout } = await execFileAsync('git', ['status', '--short', '--untracked-files=normal'], {
    cwd: rootDir,
  });

  const changedFiles: string[] = [];
  const untrackedFiles: string[] = [];

  for (const rawLine of stdout.split('\n').map((line) => line.trimEnd()).filter(Boolean)) {
    if (rawLine.startsWith('?? ')) {
      untrackedFiles.push(rawLine.slice(3));
      continue;
    }

    const payload = rawLine.slice(3);
    const renamedTarget = payload.includes(' -> ') ? payload.split(' -> ').at(-1) ?? payload : payload;
    changedFiles.push(renamedTarget);
  }

  return {
    changedFiles,
    untrackedFiles,
  };
}

export async function observeWorkspaceChange(
  context: RuntimeContext,
  dependencies: WorkspaceChangeDependencies = {},
): Promise<WorkspaceChangeObservation> {
  const previousSnapshot = normalizeWorkspaceSnapshot(
    context.state.workspaceSnapshot ?? {
      changedFiles: [],
      untrackedFiles: [],
      lastObservedAt: null,
    },
  );

  let gitStatus: WorkspaceStatus = {
    changedFiles: [],
    untrackedFiles: [],
  };
  let usedFilesystemFallback = false;

  try {
    gitStatus = await (dependencies.runGitStatus ?? readGitWorkspaceStatus)(context.paths.rootDir);
  } catch {
    usedFilesystemFallback = true;
  }

  const filesystemChanges = await (dependencies.scanFilesystem ?? scanWorkspaceFilesystem)(
    context.paths.rootDir,
    previousSnapshot.lastObservedAt,
  );
  const gitKnownPaths = new Set([
    ...gitStatus.changedFiles.map(normalizeRelativePath),
    ...gitStatus.untrackedFiles.map(normalizeRelativePath),
  ]);
  const mergedFilesystemChanges = filesystemChanges.filter((filePath) => !gitKnownPaths.has(normalizeRelativePath(filePath)));

  const nextSnapshot = normalizeWorkspaceSnapshot({
    changedFiles: [...gitStatus.changedFiles, ...mergedFilesystemChanges],
    untrackedFiles: gitStatus.untrackedFiles,
    lastObservedAt: context.now.toISOString(),
  });

  if (nextSnapshot.changedFiles.length === 0 && nextSnapshot.untrackedFiles.length === 0) {
    return {
      snapshot: nextSnapshot,
      digest: null,
      usedFilesystemFallback,
    };
  }

  if (snapshotsMatch(previousSnapshot, nextSnapshot)) {
    return {
      snapshot: nextSnapshot,
      digest: null,
      usedFilesystemFallback,
    };
  }

  return {
    snapshot: nextSnapshot,
    digest: buildWorkspaceDigest(nextSnapshot),
    usedFilesystemFallback,
  };
}

export function createWorkspaceChangeSensor(
  dependencies: WorkspaceChangeDependencies = {},
): SensorDefinition {
  return {
    id: 'workspace-change',
    costTier: 'medium',
    minIntervalMinutes: 10,
    cacheable: false,
    get: async (context) => {
      const observation = await observeWorkspaceChange(context, dependencies);
      if (!observation.digest) {
        return null;
      }

      return {
        sensorId: 'workspace-change',
        observedAt: context.now.toISOString(),
        value: observation.digest,
      };
    },
  };
}

export const workspaceChangeSensor = createWorkspaceChangeSensor();
