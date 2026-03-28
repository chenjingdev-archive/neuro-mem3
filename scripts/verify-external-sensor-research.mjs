import { readFile } from 'node:fs/promises';

const plan = await readFile(new URL('../.gsd/milestones/M001/slices/S04/S04-PLAN.md', import.meta.url), 'utf8');
const requirements = await readFile(new URL('../.gsd/REQUIREMENTS.md', import.meta.url), 'utf8');
const registry = await readFile(new URL('../src/nodes/registry.ts', import.meta.url), 'utf8');

function sectionBetween(content, heading, nextHeading) {
  const start = content.indexOf(heading);
  if (start === -1) {
    throw new Error(`Missing section heading: ${heading}`);
  }

  const after = content.slice(start);
  const end = nextHeading ? after.indexOf(nextHeading) : -1;
  return end === -1 ? after : after.slice(0, end);
}

function requirePhrases(section, checks, label) {
  for (const [description, phrase] of checks) {
    if (!section.includes(phrase)) {
      throw new Error(`${label} is missing ${description}: ${phrase}`);
    }
  }
}

const researchSection = sectionBetween(
  plan,
  '## Deferred external sensor research notes',
  '### Local verification path',
);

requirePhrases(
  researchSection,
  [
    ['the M001 deferment statement', 'do not authorize live network calls in M001'],
    ['the registry boundary', 'src/nodes/registry.ts'],
    ['the rollout gate', '## Deferred external sensor research notes'],
  ],
  'S04 research section',
);

const weatherSection = sectionBetween(plan, '### `weather`', '### `news`');
requirePhrases(
  weatherSection,
  [
    ['source options', 'public weather APIs'],
    ['TTL', 'target TTL: 30 minutes'],
    ['stale window', 'allow stale-read reuse up to 6 hours'],
    ['fallback', 'skip the node entirely'],
    ['source labeling', 'provider name'],
    ['failure persistence', 'consecutiveFailures'],
  ],
  'weather section',
);

const newsSection = sectionBetween(plan, '### `news`', '### `web search`');
requirePhrases(
  newsSection,
  [
    ['source options', 'curated RSS/Atom feeds'],
    ['TTL', 'target TTL: 2 hours'],
    ['stale window', 'allow stale-read reuse up to 24 hours'],
    ['fallback', 'skip the node instead of emitting unlabeled'],
    ['source labeling', 'publication name'],
    ['failure persistence', 'last good bundle hash'],
  ],
  'news section',
);

const searchSection = sectionBetween(plan, '### `web search`', '### Cross-cutting rollout gate');
requirePhrases(
  searchSection,
  [
    ['source options', 'generic web-search APIs'],
    ['TTL', 'target TTL: 6 hours'],
    ['stale window', 'allow stale-read reuse up to 24 hours'],
    ['fallback', 'skip the node and rely on local sensors instead'],
    ['source labeling', 'normalized query'],
    ['failure persistence', 'retryAfter'],
  ],
  'web search section',
);

requirePhrases(
  requirements,
  [
    ['weather deferment', 'Weather must be cache-first per normalized location'],
    ['news deferment', 'News must be cache-first per curated source set or topic'],
    ['web search deferment', 'Web search must be cache-first per normalized query'],
    ['low-frequency guard', 'low-frequency scheduler guards'],
  ],
  'DFR001 requirement',
);

for (const candidate of ['weather', 'news', 'web search']) {
  if (registry.includes(`id: '${candidate}'`)) {
    throw new Error(`Registry unexpectedly contains deferred external node: ${candidate}`);
  }
}

console.log(
  'Verified S04 deferred external sensor research notes cover weather/news/web search source options, TTL and stale windows, fallback rules, source labels, failure persistence, and that the runtime registry still excludes those nodes.',
);
