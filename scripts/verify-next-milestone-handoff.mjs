import { readFile } from 'node:fs/promises';

const project = await readFile(new URL('../.gsd/PROJECT.md', import.meta.url), 'utf8');
const plan = await readFile(new URL('../.gsd/milestones/M001/slices/S04/S04-PLAN.md', import.meta.url), 'utf8');

function requireOrdered(content, phrases, label) {
  let lastIndex = -1;

  for (const phrase of phrases) {
    const index = content.indexOf(phrase);
    if (index === -1) {
      throw new Error(`${label} is missing phrase: ${phrase}`);
    }
    if (index < lastIndex) {
      throw new Error(`${label} is out of order around: ${phrase}`);
    }
    lastIndex = index;
  }
}

function requirePhrases(content, phrases, label) {
  for (const phrase of phrases) {
    if (!content.includes(phrase)) {
      throw new Error(`${label} is missing phrase: ${phrase}`);
    }
  }
}

requirePhrases(
  project,
  [
    '## Recommended Next Milestone',
    '`M002-ygvsv7` should follow M001 first',
    'risk/cost-first rather than feature-breadth-first',
    'session-scoped storage, bounded context packet output, and frontend-neutral MCP `prepare` / `commit` / `inspect` tool surfaces',
    '`DFR001` deferred',
    '`DFR003` deferred',
    'node scripts/verify-daily-compression-spec.mjs',
    'node scripts/verify-external-sensor-research.mjs',
  ],
  'PROJECT handoff section',
);

requireOrdered(
  project,
  [
    '1. `M002-ygvsv7` session-scoped MCP sidecar backbone.',
    '2. Promote local medium-tier nodes (`memory-fragment`, `workspace-change`, `question-gen`) from documented contracts to implementation after session-scoped storage exists.',
    '3. Add the deferred daily compression loop as the first retention-oriented expansion after session artifacts are session-scoped.',
    '4. Pilot `weather` before `news` and `web search`;',
    '5. Keep GUI or desktop work last, after backend/MCP/session boundaries are stable enough that a UI would not duplicate orchestration.',
  ],
  'PROJECT follow-up order',
);

requirePhrases(
  plan,
  [
    '## Deferred external sensor research notes',
    'do not authorize live network calls in M001',
    'src/nodes/registry.ts',
    '## Deferred daily compression loop',
    'future daily summarization loop',
    '## Next milestone handoff notes',
    'Execute M002 in order: S01 session-scoped turn loop → S02 MCP memory tool surface → S03 frontend connection and UAT.',
    'risk/cost-first, not feature-breadth-first',
    'Promote new active requirements for session-scoped storage, bounded context packet output, and frontend-neutral MCP `prepare` / `commit` / `inspect` tool surfaces in M002.',
  ],
  'S04 handoff plan',
);

requireOrdered(
  plan,
  [
    '1. `M002-ygvsv7` session-scoped MCP sidecar backbone.',
    '2. Promote local medium-tier nodes (`memory-fragment`, `workspace-change`, `question-gen`) from documented contracts to implementation only after session-scoped storage exists.',
    '3. Keep the deferred daily compression loop as the first retention-oriented expansion after session artifacts are session-scoped.',
    '4. Pilot `weather` before `news` and `web search`;',
    '5. Keep GUI or desktop surface last, after backend/MCP/session boundaries and deferred-runtime loops are stable.',
  ],
  'S04 follow-up order',
);

console.log(
  'Verified PROJECT and S04 handoff notes make the next milestone explicit, order follow-up candidates by risk/cost, name reusable verification assets, and preserve deferred external-sensor and daily-compression boundaries.',
);
