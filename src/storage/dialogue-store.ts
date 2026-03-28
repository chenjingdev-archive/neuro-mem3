import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DialogueMessage, RuntimePaths } from '../core/types.js';

async function ensureParentDirectory(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

export async function loadDialogue(paths: RuntimePaths): Promise<DialogueMessage[]> {
  try {
    const raw = await readFile(paths.dialogueFile, 'utf8');
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as DialogueMessage);
  } catch {
    return [];
  }
}

export async function appendDialogueMessage(paths: RuntimePaths, message: DialogueMessage): Promise<void> {
  await ensureParentDirectory(paths.dialogueFile);
  await appendFile(paths.dialogueFile, JSON.stringify(message) + '\n', 'utf8');
}
