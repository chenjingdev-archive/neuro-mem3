import { readFile } from 'node:fs/promises';

const boundaryMap = [
  {
    artifact: 'runtime paths',
    owner: 'src/core/paths.ts',
    evidence: ['stateFile', 'eventsFile', 'dialogueFile', 'wordsFile', 'memoriesDir'],
  },
  {
    artifact: 'runtime state shape',
    owner: 'src/core/types.ts',
    evidence: ['export type RuntimeState', 'export type WorkspaceSnapshot', 'export type SelfState'],
  },
  {
    artifact: 'state persistence',
    owner: 'src/storage/state-store.ts',
    evidence: ['loadState', 'saveState'],
  },
  {
    artifact: 'tick event shape',
    owner: 'src/core/types.ts',
    evidence: ['export type TickEvent'],
  },
  {
    artifact: 'event persistence',
    owner: 'src/storage/event-log.ts',
    evidence: ['appendEvent', 'readRecentEvents'],
  },
  {
    artifact: 'dialogue shape',
    owner: 'src/core/types.ts',
    evidence: ['export type DialogueMessage'],
  },
  {
    artifact: 'dialogue persistence',
    owner: 'src/storage/dialogue-store.ts',
    evidence: ['loadDialogue'],
  },
  {
    artifact: 'node and sensor contracts',
    owner: 'src/core/types.ts',
    evidence: ['export type NodeDefinition', 'export type SensorDefinition', 'export type SensorResult'],
  },
  {
    artifact: 'registered runtime nodes',
    owner: 'src/nodes/registry.ts',
    evidence: ['export const nodeRegistry'],
  },
  {
    artifact: 'sensor implementations',
    owner: 'src/sensors/',
    evidence: [
      'src/sensors/system-time.sensor.ts',
      'src/sensors/recent-dialogue.sensor.ts',
      'src/sensors/random-word.sensor.ts',
      'src/sensors/introspection.sensor.ts',
      'src/sensors/silence.sensor.ts',
    ],
  },
  {
    artifact: 'words corpus file',
    owner: 'src/core/paths.ts -> data/words.txt',
    evidence: ['wordsFile'],
  },
  {
    artifact: 'memory fragment directory',
    owner: 'src/core/paths.ts -> data/memories/',
    evidence: ['memoriesDir'],
  },
  {
    artifact: 'workspace snapshot state slot',
    owner: 'src/core/types.ts / src/storage/state-store.ts',
    evidence: ['workspaceSnapshot', 'changedFiles', 'untrackedFiles'],
  },
];

const uniqueOwners = new Set(boundaryMap.map((entry) => entry.artifact));
if (uniqueOwners.size !== boundaryMap.length) {
  throw new Error('Duplicate artifact entries found in boundary map.');
}

for (const entry of boundaryMap) {
  if (entry.owner.includes('->')) {
    const [sourceFile] = entry.owner.split(' -> ');
    const content = await readFile(sourceFile, 'utf8');
    for (const token of entry.evidence) {
      if (!content.includes(token)) {
        throw new Error(`Missing evidence token "${token}" for ${entry.artifact} in ${sourceFile}`);
      }
    }
    continue;
  }

  if (entry.owner.includes(' / ')) {
    const files = entry.owner.split(' / ');
    for (const [index, file] of files.entries()) {
      const content = await readFile(file, 'utf8');
      const token = entry.evidence[index];
      if (!content.includes(token)) {
        throw new Error(`Missing evidence token "${token}" for ${entry.artifact} in ${file}`);
      }
    }
    continue;
  }

  if (entry.owner.endsWith('/')) {
    for (const file of entry.evidence) {
      await readFile(file, 'utf8');
    }
    continue;
  }

  const content = await readFile(entry.owner, 'utf8');
  for (const token of entry.evidence) {
    if (!content.includes(token)) {
      throw new Error(`Missing evidence token "${token}" for ${entry.artifact} in ${entry.owner}`);
    }
  }
}

console.log(`Verified ${boundaryMap.length} runtime boundary assignments with unique artifact ownership.`);
