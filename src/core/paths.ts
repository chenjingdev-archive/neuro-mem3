import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RuntimePaths } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../..');
const dataDir = path.join(rootDir, 'data');

export function getRuntimePaths(): RuntimePaths {
  return {
    rootDir,
    dataDir,
    stateFile: path.join(dataDir, 'state.json'),
    eventsFile: path.join(dataDir, 'events.jsonl'),
    dialogueFile: path.join(dataDir, 'dialogue.jsonl'),
    wordsFile: path.join(dataDir, 'words.txt'),
    memoriesDir: path.join(dataDir, 'memories'),
  };
}
