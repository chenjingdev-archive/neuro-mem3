import { readFile } from 'node:fs/promises';

const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
const heading = '### `workspace-change`';
const start = readme.indexOf(heading);

if (start === -1) {
  throw new Error('Missing workspace-change section in README.md');
}

const afterHeading = readme.slice(start);
const end = afterHeading.indexOf('\n### `question-gen`');

if (end === -1) {
  throw new Error('Could not find the end of the workspace-change section.');
}

const section = afterHeading.slice(0, end);

const requiredPhrases = [
  ['source mentions workspaceSnapshot', 'workspaceSnapshot'],
  ['source mentions git status', 'git status --short --untracked-files=normal'],
  ['source mentions file timestamps', 'mtimeMs'],
  ['marks the node as medium cost', '- **Cost**: `medium`'],
  ['documents meaningful change promotion', '**Meaningful change promotion rule**'],
  ['documents new-file promotion', 'newly seen untracked file'],
  ['documents noise suppression', '**Noise suppression**'],
  ['ignores session state self-writes', 'data/sessions/<sessionId>/state.json'],
  ['ignores session event self-writes', 'data/sessions/<sessionId>/events.jsonl'],
  ['ignores session dialogue self-writes', 'data/sessions/<sessionId>/dialogue.jsonl'],
  ['suppresses planner/generated noise', '.gsd/'],
  ['documents no-change handling', '**No-change / silence behavior**'],
  ['dedupes identical snapshots', 'current normalized snapshot matches the previous snapshot exactly'],
  ['documents graceful degradation', '**Graceful degradation contract**'],
  ['falls back when git is unavailable', 'if Git is unavailable'],
  ['documents a local verification path', '**Local verification path**'],
  ['includes the session-scoped ignored-path example', 'data/sessions/demo-workspace/events.jsonl'],
  ['includes the verification script command', 'node scripts/verify-workspace-change-spec.mjs'],
];

for (const [label, phrase] of requiredPhrases) {
  if (!section.includes(phrase)) {
    throw new Error(`README workspace-change spec is missing: ${label} (${phrase})`);
  }
}

console.log(
  'Verified workspace-change node spec covers source inputs, promotion rules, session-scoped noise suppression, no-change behavior, graceful degradation, and local verification commands.',
);
