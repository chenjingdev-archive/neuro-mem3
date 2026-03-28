import { readFile } from 'node:fs/promises';

const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
const heading = '### `question-gen`';
const start = readme.indexOf(heading);

if (start === -1) {
  throw new Error('Missing question-gen section in README.md');
}

const afterHeading = readme.slice(start);
const end = afterHeading.indexOf('\n## Core boundary map');

if (end === -1) {
  throw new Error('Could not find the end of the question-gen section.');
}

const section = afterHeading.slice(0, end);

const requiredPhrases = [
  ['marks the node as implemented in-process', 'implemented in-process question builder'],
  ['marks the node as medium cost', '- **Cost**: `medium`'],
  ['anchors on active topic', 'context.state.activeTopic'],
  ['uses selfState signals', 'context.state.selfState'],
  ['anchors on the reflection module', 'src/reflection/reflect.ts'],
  ['inherits the knowledge shortness rule', 'Reflection outputs should stay short; this is a loop engine, not a journaling system.'],
  ['documents a single winning question target', 'choose exactly one question target for the tick'],
  ['preserves buildQuestion baseline examples', 'buildQuestion()'],
  ['documents short interrogative raw shape', 'one short Korean interrogative string'],
  ['documents one-question-or-null output', 'emit exactly one question or `null`'],
  ['requires a question mark', 'ends with `?`'],
  ['forbids journaling bundles', 'forbid lists, slashes, semicolon chains, quoted monologue, or multi-question bundles'],
  ['forbids diary-style lead-ins', 'forbid diary-style lead-ins'],
  ['targets TickEvent.question', 'TickEvent.question'],
  ['prevents a duplicate question stimulus entry', 'duplicate `question-gen` entry inside `TickEvent.stimuli[]`'],
  ['prevents a second journal surface', 'should not invent a second long-form journal surface'],
  ['documents graceful null fallback', 'return `null` instead of generic filler'],
  ['drops candidates that still read like journaling', 'drop it if it still reads like journaling'],
  ['documents the spec verification script command', 'node scripts/verify-question-gen-spec.mjs'],
  ['documents the runtime verification script command', 'node scripts/verify-question-gen-runtime.mjs'],
];

for (const [label, phrase] of requiredPhrases) {
  if (!section.includes(phrase)) {
    throw new Error(`README question-gen spec is missing: ${label} (${phrase})`);
  }
}

console.log(
  'Verified question-gen node spec covers local inputs, shortness constraints, TickEvent.question ownership, anti-journaling rules, graceful null fallback, and local verification commands.',
);
