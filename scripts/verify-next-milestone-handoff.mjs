import { readFile } from 'node:fs/promises';

const [project, requirements] = await Promise.all([
  readFile(new URL('../.gsd/PROJECT.md', import.meta.url), 'utf8'),
  readFile(new URL('../.gsd/REQUIREMENTS.md', import.meta.url), 'utf8'),
]);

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
    '- `M005-nzltkg` is complete and shipped the first bounded external weather pilot with aligned docs, verifiers, and current-state artifacts.',
    '- All currently planned milestones are complete. There is no active milestone.',
    'pnpm neuro weather set --session <sessionId> "<location...>"',
    'pnpm neuro inspect weather --session <sessionId>',
    'data/sessions/<sessionId>/external/weather.json',
    'node scripts/verify-weather-spec.mjs',
    'node scripts/verify-weather-service.mjs',
    'node scripts/verify-weather-runtime.mjs',
    'The loop emits at most one non-instant stimulus per tick across medium/external tiers.',
    '`DFR001` is no longer about whether `weather` exists at all',
    '`DFR003` remains deferred',
    '- All currently planned milestones are complete.',
    '- There is no active milestone or active slice.',
  ],
  'PROJECT weather + handoff sections',
);

requireOrdered(
  project,
  [
    '1. Add `news` only after the shipped weather pilot\'s rollout contract is stable enough to reuse.',
    '2. Add `web search` after `news`, keeping query cache/failure-state behavior explicit.',
    '3. Keep GUI or desktop work last, after backend/MCP/session boundaries, retention, and the external rollout contract are all stable.',
  ],
  'PROJECT follow-up order',
);

requirePhrases(
  requirements,
  [
    'DFR001: The first external weather pilot is now shipped, but broader external rollout is still deferred.',
    'weather` must stay cache-first per normalized location',
    '`news` remains deferred and must be cache-first per curated source set or topic',
    '`web search` remains deferred and must be cache-first per normalized query',
    'DFR003: GUI or desktop surface.',
  ],
  'REQUIREMENTS external rollout boundary',
);

console.log('Verified PROJECT and REQUIREMENTS now reflect shipped weather, the reusable weather verifier set, and the post-M005 follow-up order of news → web search → GUI.');
