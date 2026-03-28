import { readFile } from 'node:fs/promises';
import type { DialogueMessage, RuntimePaths } from '../core/types.js';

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
