import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RuntimePaths, SessionId } from './types.js';

export type RuntimePathOptions = {
  rootDir?: string;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultRootDir = path.resolve(__dirname, '../..');
const sessionIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export const DEFAULT_SESSION_ID = 'default';

export function validateSessionId(sessionId: string): SessionId {
  if (sessionId.trim().length === 0) {
    throw new Error('sessionId must not be blank.');
  }

  if (sessionId !== sessionId.trim()) {
    throw new Error('sessionId must not include surrounding whitespace.');
  }

  if (sessionId.includes('/') || sessionId.includes('\\') || sessionId.includes('..')) {
    throw new Error('sessionId must not contain path separators or traversal tokens.');
  }

  if (!sessionIdPattern.test(sessionId)) {
    throw new Error('sessionId must use only letters, numbers, hyphens, and underscores.');
  }

  return sessionId;
}

export function getRuntimePaths(
  sessionId: string = DEFAULT_SESSION_ID,
  options: RuntimePathOptions = {},
): RuntimePaths {
  const rootDir = path.resolve(options.rootDir ?? defaultRootDir);
  const dataDir = path.join(rootDir, 'data');
  const sessionsDir = path.join(dataDir, 'sessions');
  const safeSessionId = validateSessionId(sessionId);
  const sessionDir = path.resolve(sessionsDir, safeSessionId);
  const sessionsRoot = path.resolve(sessionsDir);

  if (sessionDir === sessionsRoot || !sessionDir.startsWith(`${sessionsRoot}${path.sep}`)) {
    throw new Error(`Resolved session path escaped data/sessions/: ${sessionDir}`);
  }

  return {
    rootDir,
    dataDir,
    sessionsDir,
    sessionId: safeSessionId,
    sessionDir,
    stateFile: path.join(sessionDir, 'state.json'),
    eventsFile: path.join(sessionDir, 'events.jsonl'),
    dialogueFile: path.join(sessionDir, 'dialogue.jsonl'),
    wordsFile: path.join(dataDir, 'words.txt'),
    memoriesDir: path.join(dataDir, 'memories'),
  };
}
